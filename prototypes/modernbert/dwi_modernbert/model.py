"""One ModernBERT encoder and one shared attention adapter, reused for both passes."""
from dataclasses import asdict, dataclass, replace
import hashlib
from importlib.metadata import version
import json
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F
from peft import LoraConfig, get_peft_model
from safetensors.torch import load_file, save_file
from transformers import AutoTokenizer, ModernBertConfig, ModernBertForMaskedLM
from .sequence import sequence_loss, edit_sequence_loss

BASE_MODEL = "answerdotai/ModernBERT-base"
BASE_REVISION = "8949b909ec900327062f0ebf497f51aef5e6f0c8"
ROLES = ("action", "target", "condition", "exception", "scope", "quantity", "comparator", "literal", "unresolved")
RELATIONS = ("target", "condition", "exception", "scope", "quantity", "comparator", "before", "reference", "same-node")
MODALITIES = ("required", "permitted", "prohibited", "unspecified")
OUTCOMES = ("proposal", "unchanged", "needs-context")
QUESTION_KINDS = ("target", "scope", "condition", "decision", "reference")
QUESTIONS = (
    "Which file or component is the target?",
    "What scope should this request cover?",
    "Which condition must be satisfied?",
    "What decision should be used here?",
    "What does this reference refer to?",
)


@dataclass(frozen=True)
class Recipe:
    rank: int = 8
    alpha: int = 16
    max_insert_tokens: int = 8
    max_tokens: int = 512
    max_spans: int = 64
    max_units: int = 2048
    # Missing fields in the original checkpoint retain its exact architecture/objective.
    feature_version: int = 1
    balanced_loss: bool = False
    structured_spans: bool = False
    rewrite_refinement: bool = False
    gate_refinement: bool = False
    normalized_gates: bool = False
    binary_gate: bool = False

    def __post_init__(self):
        if min(self.rank, self.alpha, self.max_insert_tokens, self.max_spans, self.max_units) < 1 or self.max_tokens < 4:
            raise ValueError("Recipe sizes must be positive; the token budget must include special tokens.")
        if self.feature_version not in (1, 2):
            raise ValueError("Unknown source-feature version.")
        if self.gate_refinement and not self.rewrite_refinement:
            raise ValueError("Gate refinement requires the source-aware rewrite features.")

    @property
    def coordinate_width(self):
        return 4 if self.feature_version == 1 else 12


def balanced_cross_entropy(logits, labels):
    """Give each observed class equal loss mass; absent classes receive no invented labels."""
    losses = F.cross_entropy(logits, labels, reduction="none")
    return torch.stack([losses[labels == label].mean() for label in labels.unique()]).mean()


class ModernBertSkill(nn.Module):
    def __init__(self, backbone, recipe=Recipe(), *, base_model=BASE_MODEL, base_revision=BASE_REVISION):
        super().__init__()
        self.recipe, self.base_model, self.base_revision = recipe, base_model, base_revision
        self.backbone = backbone
        backbone.requires_grad_(False)
        # Match attention modules only, never the similarly named MLP projections.
        backbone.model = get_peft_model(backbone.model, LoraConfig(
            r=recipe.rank, lora_alpha=recipe.alpha, lora_dropout=0.0, bias="none",
            target_modules=r"layers\.\d+\.attn\.(Wqkv|Wo)",
        ))
        backbone.head.requires_grad_(True)
        if backbone.decoder.bias is not None:
            backbone.decoder.bias.requires_grad_(True)
        width = backbone.config.hidden_size
        self.unit_projection = nn.Sequential(nn.Linear(width + recipe.coordinate_width, width), nn.GELU())
        self.roles = nn.Linear(width, len(ROLES) * 3)  # Independent BIO channels allow overlapping roles.
        self.edit = nn.Linear(width, 2)  # KEEP / DELETE.
        self.insert_length = nn.Linear(width * 2, recipe.max_insert_tokens + 1)
        self.outcome = nn.Linear(width, len(OUTCOMES))
        self.modality = nn.Linear(width, len(MODALITIES))
        self.question = nn.Linear(width, len(QUESTION_KINDS))
        self.span_role = nn.Embedding(len(ROLES), width)
        # Ordered concatenation is directional; two independent labels may relate the same pair.
        self.relation = nn.Sequential(nn.Linear(width * 4, width), nn.GELU(), nn.Linear(width, len(RELATIONS)))
        if recipe.structured_spans:
            self.bio_transitions = nn.Parameter(torch.zeros(len(ROLES), 3, 3))
        if recipe.rewrite_refinement:
            self._add_rewrite_heads()
            self.lock_clarification()
        if recipe.gate_refinement:
            self._add_gate_heads()
            self.lock_rewrites()

    @classmethod
    def pretrained(cls, recipe=Recipe(), *, local_files_only=False, base_directory=None):
        model = ModernBertForMaskedLM.from_pretrained(
            base_directory or BASE_MODEL, revision=BASE_REVISION, attn_implementation="sdpa",
            reference_compile=False, low_cpu_mem_usage=True, use_safetensors=True,
            local_files_only=local_files_only,
        )
        tokenizer = AutoTokenizer.from_pretrained(base_directory or BASE_MODEL, revision=BASE_REVISION, local_files_only=local_files_only)
        return cls(model, recipe), tokenizer

    @classmethod
    def tiny(cls, vocab_size, recipe=Recipe(max_tokens=128), *, pad_id=0, cls_id=1, sep_id=2):
        config = ModernBertConfig(vocab_size=vocab_size, hidden_size=32, intermediate_size=48,
            num_hidden_layers=2, num_attention_heads=4, max_position_embeddings=recipe.max_tokens,
            local_attention=32, global_attn_every_n_layers=2, pad_token_id=pad_id,
            cls_token_id=cls_id, bos_token_id=cls_id, sep_token_id=sep_id, eos_token_id=sep_id,
            reference_compile=False, attention_dropout=0.0, mlp_dropout=0.0, embedding_dropout=0.0)
        config._attn_implementation = "sdpa"
        return cls(ModernBertForMaskedLM(config), recipe, base_model="tiny-random-modernbert", base_revision="fixture-v1")

    def encode(self, ids):
        if ids.shape[-1] > min(self.recipe.max_tokens, self.backbone.config.max_position_embeddings):
            raise ValueError("Complete input exceeds the prototype token budget; truncation is forbidden.")
        return self.backbone.model(input_ids=ids, attention_mask=torch.ones_like(ids), return_dict=True).last_hidden_state

    def plan(self, ids, pooling, coordinates, unit_bytes=None):
        hidden = self.encode(ids)[0]  # Prototype batches one complete request at a time.
        return self.plan_hidden(hidden, pooling, coordinates, unit_bytes)

    def plan_hidden(self, hidden, pooling, coordinates, unit_bytes=None):
        units = self.unit_projection(torch.cat((pooling @ hidden, coordinates), dim=-1))
        rewrite = units
        if self.recipe.rewrite_refinement:
            if unit_bytes is None:
                raise ValueError("Rewrite refinement requires exact source-unit bytes.")
            mask = (unit_bytes != 0).unsqueeze(-1)
            chars = (self.rewrite_bytes(unit_bytes) * mask).sum(1) / mask.sum(1).clamp_min(1)
            local, _ = self.rewrite_sequence(torch.cat((self.rewrite_input(units), chars), dim=-1).unsqueeze(0))
            rewrite = units + self.rewrite_residual(local[0])
        left = torch.cat((hidden[:1], rewrite), dim=0)
        right = torch.cat((rewrite, hidden[-1:]), dim=0)
        roles = self.roles(units).view(-1, len(ROLES), 3)
        outcome = self.outcome(hidden[0])
        if self.recipe.gate_refinement:
            residual = self.gate_evidence(torch.cat((units, rewrite), dim=-1))
            roles = torch.cat((roles[:, :-1], (roles[:, -1] + residual).unsqueeze(1)), dim=1)
            pooled = torch.cat((units.mean(0), units.max(0).values, rewrite.mean(0), rewrite.max(0).values))
            if self.recipe.binary_gate:
                evidence = torch.logsumexp(roles[:, -1, 1:], dim=-1) - roles[:, -1, 0]
                unit_count = evidence.new_ones(()) * evidence.shape[0]
                summary = torch.stack((evidence.max(), evidence.mean(), torch.logsumexp(evidence, dim=0) - unit_count.log()))
                context_gate = torch.stack((outcome[:2].max(), outcome[2])) + self.gate_outcome(torch.cat((pooled, summary)))
                # A resolved request is lowered through the exact plan; an empty plan is KEEP.
                outcome = torch.stack((context_gate[0], context_gate[0] - 10000, context_gate[1]))
            else:
                outcome = outcome + self.gate_outcome(pooled)
        result = {"units": units, "rewrite_units": rewrite, "roles": roles,
            "edit": self.edit(rewrite), "length": self.insert_length(torch.cat((left, right), dim=-1)),
            "outcome": outcome}
        if self.recipe.gate_refinement and self.recipe.binary_gate:
            result["context_gate"] = context_gate
        return result

    def span_heads(self, units, spans):
        if len(spans) > self.recipe.max_spans:
            raise ValueError("Span candidate budget exceeded.")
        features = torch.stack([units[start:end].mean(0) + self.span_role.weight[role] for start, end, role in spans]) if spans else units.new_empty((0, units.shape[-1]))
        return self.score_span_features(features)

    def score_span_features(self, features):
        count, width = features.shape
        a, b = features[:, None].expand(count, count, width), features[None, :].expand(count, count, width)
        pairs = torch.cat((a, b, a * b, a - b), dim=-1)
        return {"relation": self.relation(pairs), "modality": self.modality(features), "question": self.question(features)}

    def insertion_logits(self, ids, positions, source_context=None):
        # Gather BEFORE the vocabulary projection. There is no [sequence, vocabulary] allocation.
        if not positions:
            return self.backbone.decoder.weight.new_empty((0, self.backbone.config.vocab_size))
        selected = self.encode(ids)[0, positions]
        return self.project_insertions(selected, source_context)

    def project_insertions(self, selected, source_context=None):
        if self.recipe.rewrite_refinement:
            if source_context is None or source_context.shape != selected.shape:
                raise ValueError("Every insertion slot requires its original source context.")
            selected = selected + self.generation_source(source_context)
        return self.backbone.decoder(self.backbone.head(selected))

    def insertion_context(self, output, keep, owners):
        if not self.recipe.rewrite_refinement:
            return None
        units = output["rewrite_units"]
        contexts = []
        for gap in owners:
            end = gap
            while end < len(keep) and keep[end] == 1:
                end += 1
            # Replacement slots retain the deleted source; pure insertions use both neighbors.
            start, end = (gap, end) if end > gap else (max(0, gap - 1), min(len(keep), gap + 1))
            contexts.append(units[start:end].mean(0))
        return torch.stack(contexts) if contexts else units.new_empty((0, units.shape[-1]))

    def _add_rewrite_heads(self):
        width = self.backbone.config.hidden_size
        self.rewrite_bytes = nn.Embedding(257, 32, padding_idx=0)
        self.rewrite_input = nn.Linear(width, 64)
        self.rewrite_sequence = nn.GRU(96, 64, batch_first=True, bidirectional=True)
        self.rewrite_residual = nn.Linear(128, width)
        nn.init.zeros_(self.rewrite_residual.weight)
        nn.init.zeros_(self.rewrite_residual.bias)
        self.generation_source = nn.Linear(width, width, bias=False)
        nn.init.zeros_(self.generation_source.weight)
        self.edit_transitions = nn.Parameter(torch.zeros(2, 2))

    def lock_clarification(self):
        # Freeze the entire learned interpretation path, including the shared LoRA.
        self.requires_grad_(False)
        for name, parameter in self.named_parameters():
            if name.startswith(("rewrite_", "generation_source.", "edit.", "insert_length.", "backbone.head.")) or name in ("edit_transitions", "backbone.decoder.bias"):
                parameter.requires_grad_(True)

    def enable_rewrite_refinement(self):
        if not self.recipe.rewrite_refinement:
            self._add_rewrite_heads()
            self.recipe = replace(self.recipe, rewrite_refinement=True)
        self.lock_clarification()

    def _add_gate_heads(self):
        width = self.backbone.config.hidden_size
        def head(inputs, outputs):
            if self.recipe.normalized_gates:
                return nn.Sequential(nn.LayerNorm(inputs), nn.Linear(inputs, 128), nn.LayerNorm(128), nn.GELU(), nn.Linear(128, outputs))
            return nn.Sequential(nn.Linear(inputs, 128), nn.GELU(), nn.Linear(128, outputs))
        self.gate_evidence = head(width * 2, 3)
        self.gate_outcome = head(width * 4 + (3 if self.recipe.binary_gate else 0), 2 if self.recipe.binary_gate else len(OUTCOMES))
        for head in (self.gate_evidence, self.gate_outcome):
            nn.init.zeros_(head[-1].weight)
            nn.init.zeros_(head[-1].bias)

    def lock_rewrites(self):
        # Only ambiguity decisions and insertion lengths change in this phase.
        self.requires_grad_(False)
        for name, parameter in self.named_parameters():
            if name.startswith(("gate_", "insert_length.")):
                parameter.requires_grad_(True)

    def enable_gate_refinement(self):
        if not self.recipe.rewrite_refinement or not self.recipe.structured_spans:
            raise ValueError("Gate refinement requires a structured source-aware rewrite checkpoint.")
        if not self.recipe.gate_refinement:
            self.recipe = replace(self.recipe, gate_refinement=True, normalized_gates=True, binary_gate=True)
            self._add_gate_heads()
        self.lock_rewrites()

    def refine_task_heads(self, *, evidence_only=False):
        """Refit evidence, question types and deletion decisions on fixed source features."""
        if not (self.recipe.gate_refinement and self.recipe.binary_gate and self.recipe.structured_spans):
            raise ValueError("Task-head refinement requires the structured binary-gate checkpoint.")
        self.requires_grad_(False)
        for name, parameter in self.named_parameters():
            if name.startswith("gate_evidence.") or (not evidence_only and (name.startswith(("question.", "edit.")) or name == "edit_transitions")):
                parameter.requires_grad_(True)

    def head_parameters(self):
        # Persist learned heads even when this training phase freezes them.
        return {name: parameter for name, parameter in self.named_parameters()
            if not name.startswith("backbone.") or name.startswith("backbone.head.") or name == "backbone.decoder.bias"}

    def loss(self, item):
        output = self.plan(item.ids, item.pooling, item.coordinates, item.unit_bytes)
        zero = output["units"].sum() * 0
        losses = {"outcome": F.cross_entropy(output["context_gate"].unsqueeze(0), (item.outcome == OUTCOMES.index("needs-context")).long())
            if self.recipe.binary_gate else F.cross_entropy(output["outcome"].unsqueeze(0), item.outcome)}
        classification = balanced_cross_entropy if self.recipe.balanced_loss else F.cross_entropy
        edit_classification = F.cross_entropy if self.recipe.rewrite_refinement else classification
        losses["edit"] = edit_classification(output["edit"], item.keep) if item.keep is not None else zero
        if self.recipe.rewrite_refinement and item.keep is not None:
            losses["edit"] = losses["edit"] + edit_sequence_loss(output["edit"], item.keep, self.edit_transitions)
        losses["length"] = classification(output["length"], item.lengths) if item.lengths is not None else zero
        if item.roles is None:
            losses["roles"] = zero
        elif self.recipe.gate_refinement:
            losses["roles"] = classification(output["roles"][:, -1], item.roles[:, -1])
        elif self.recipe.balanced_loss:
            losses["roles"] = torch.stack([classification(output["roles"][:, role], item.roles[:, role]) for role in range(len(ROLES))]).mean()
        else:
            losses["roles"] = F.cross_entropy(output["roles"].reshape(-1, 3), item.roles.reshape(-1))
        if self.recipe.structured_spans and item.roles is not None:
            selected = slice(-1, None) if self.recipe.gate_refinement else slice(None)
            losses["roles"] = losses["roles"] + sequence_loss(output["roles"][:, selected], item.roles[:, selected], self.bio_transitions[selected])
        spans = self.span_heads(output["units"], item.spans)
        pairs = ~torch.eye(len(item.spans), dtype=torch.bool, device=item.ids.device)
        losses["relations"] = F.binary_cross_entropy_with_logits(spans["relation"][pairs], item.relations[pairs]) if pairs.any() else zero
        actions = item.modalities >= 0
        losses["modality"] = F.cross_entropy(spans["modality"][actions], item.modalities[actions]) if actions.any() else zero
        questions = item.questions >= 0
        losses["questions"] = F.cross_entropy(spans["question"][questions], item.questions[questions]) if questions.any() else zero
        context = self.insertion_context(output, item.keep.tolist(), item.mask_owners) if item.mask_positions else None
        losses["insertion"] = F.cross_entropy(self.insertion_logits(item.masked_ids, item.mask_positions, context), item.insert_labels) if item.mask_positions else zero
        # Each loss is a mean over its own supervised elements, not a sum weighted by span/slot length.
        return sum(losses.values()), losses

    def upgrade_source_features(self, *, balanced_loss=True):
        """Warm-start the original checkpoint without reinitializing any learned behavior."""
        if self.recipe.feature_version == 1:
            previous = self.unit_projection[0]
            expanded = nn.Linear(previous.in_features + 8, previous.out_features,
                device=previous.weight.device, dtype=previous.weight.dtype)
            with torch.no_grad():
                expanded.weight.zero_()
                expanded.weight[:, :previous.in_features].copy_(previous.weight)
                expanded.bias.copy_(previous.bias)
            self.unit_projection[0] = expanded
        self.recipe = replace(self.recipe, feature_version=2, balanced_loss=balanced_loss)

    def enable_structured_spans(self, training_examples):
        if self.recipe.structured_spans:
            return
        # Smoothed transition initialization uses training annotations only, never validation.
        counts = torch.ones(len(ROLES), 3, 3, device=next(self.parameters()).device)
        for item in training_examples:
            if item.roles is None:
                continue
            for role in range(len(ROLES)):
                pairs = item.roles[:-1, role] * 3 + item.roles[1:, role]
                counts[role] += torch.bincount(pairs, minlength=9).reshape(3, 3)
        self.bio_transitions = nn.Parameter((counts / counts.sum(-1, keepdim=True)).log())
        self.recipe = replace(self.recipe, structured_spans=True)

    def merge_adapter(self):
        self.backbone.model = self.backbone.model.merge_and_unload(safe_merge=True)

    def save(self, directory, tokenizer, *, dataset_digest, steps, training=None):
        directory = Path(directory)
        directory.mkdir(parents=True, exist_ok=False)
        # Separate artifacts: one adapter and trained heads; never duplicate the frozen vocabulary matrix.
        self.backbone.model.save_pretrained(directory / "adapter", safe_serialization=True, save_embedding_layers=False)
        heads = {name: tensor.detach().cpu().contiguous() for name, tensor in self.head_parameters().items()}
        save_file(heads, str(directory / "heads.safetensors"))
        self.backbone.config.save_pretrained(directory / "core-config")
        tokenizer.save_pretrained(directory / "tokenizer")
        if self.base_model == "tiny-random-modernbert":
            # Tiny fixtures need their random frozen core too, to make save/reload reproducible.
            frozen = {name: p.detach().cpu().contiguous().clone() for name, p in self.named_parameters()
                if name not in heads and "lora_" not in name}
            save_file(frozen, str(directory / "fixture-core.safetensors"))
        files = {str(file.relative_to(directory)): hashlib.sha256(file.read_bytes()).hexdigest()
            for file in sorted(directory.rglob("*")) if file.is_file()}
        manifest = {"schemaVersion": 1, "base_model": self.base_model, "base_revision": self.base_revision,
            "recipe": asdict(self.recipe), "dataset_sha256": dataset_digest, "steps": steps,
            "training": training, "libraries": {name: version(name) for name in ("torch", "transformers", "peft", "tokenizers", "safetensors")},
            "roles": ROLES, "relations": RELATIONS, "modalities": MODALITIES,
            "outcomes": OUTCOMES, "question_kinds": QUESTION_KINDS, "files": files}
        (directory / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

    @classmethod
    def load(cls, directory, *, local_files_only=True, base_directory=None):
        directory = Path(directory)
        manifest = json.loads((directory / "manifest.json").read_text())
        for key, expected in (("roles", ROLES), ("relations", RELATIONS), ("modalities", MODALITIES), ("outcomes", OUTCOMES), ("question_kinds", QUESTION_KINDS)):
            if manifest.get(key) != list(expected) or manifest.get("schemaVersion") != 1:
                raise ValueError("Checkpoint label/schema mismatch.")
        inventory = {str(file.relative_to(directory)) for file in directory.rglob("*") if file.is_file() and file.name != "manifest.json"}
        if set(manifest["files"]) != inventory:
            raise ValueError("Checkpoint inventory mismatch.")
        for name, digest in manifest["files"].items():
            file = directory / name
            if not file.resolve().is_relative_to(directory.resolve()) or hashlib.sha256(file.read_bytes()).hexdigest() != digest:
                raise ValueError("Checkpoint file digest mismatch: " + name)
        recipe = Recipe(**manifest["recipe"])
        if manifest["base_model"] == "tiny-random-modernbert":
            core = ModernBertForMaskedLM(ModernBertConfig.from_pretrained(directory / "core-config"))
            model = cls(core, recipe, base_model=manifest["base_model"], base_revision=manifest["base_revision"])
            model.load_state_dict(load_file(str(directory / "fixture-core.safetensors")), strict=False)
        else:
            if (manifest["base_model"], manifest["base_revision"]) != (BASE_MODEL, BASE_REVISION):
                raise ValueError("Checkpoint is bound to a different base model.")
            model, _ = cls.pretrained(recipe, local_files_only=local_files_only, base_directory=base_directory)
        from peft import set_peft_model_state_dict
        adapter = load_file(str(directory / "adapter" / "adapter_model.safetensors"))
        from peft import get_peft_model_state_dict
        if set(adapter) != set(get_peft_model_state_dict(model.backbone.model, save_embedding_layers=False)):
            raise ValueError("Adapter parameter mismatch.")
        result = set_peft_model_state_dict(model.backbone.model, adapter)
        if result.unexpected_keys:
            raise ValueError("Unexpected adapter parameters.")
        heads = load_file(str(directory / "heads.safetensors"))
        expected = set(model.head_parameters())
        if set(heads) != expected:
            raise ValueError("Task head parameter mismatch.")
        model.load_state_dict(heads, strict=False)
        return model, AutoTokenizer.from_pretrained(directory / "tokenizer", local_files_only=True)
