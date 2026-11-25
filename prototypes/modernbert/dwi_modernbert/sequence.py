"""Small linear-chain BIO head: exact dynamic programming, shared encoder emissions."""
import torch


def constrained(transitions):
    invalid = torch.zeros_like(transitions, dtype=torch.bool)
    invalid[:, 0, 2] = True  # I cannot follow O; adjacent B spans remain representable.
    return transitions.masked_fill(invalid, -10000.)


def log_partition(emissions, transitions):
    scores = emissions[0].clone()
    scores[:, 2] = -10000.  # A sequence starts with O or B.
    transitions = constrained(transitions)
    for step in emissions[1:]:
        scores = torch.logsumexp(scores[:, :, None] + transitions, dim=1) + step
    return torch.logsumexp(scores, dim=-1)


def sequence_loss(emissions, labels, transitions):
    transitions = constrained(transitions)
    roles = torch.arange(emissions.shape[1], device=emissions.device)
    score = emissions[0, roles, labels[0]]
    if (labels[0] == 2).any() or ((labels[:-1] == 0) & (labels[1:] == 2)).any():
        raise ValueError("Gold BIO annotations contain an orphan I.")
    for index in range(1, len(emissions)):
        score = score + transitions[roles, labels[index - 1], labels[index]] + emissions[index, roles, labels[index]]
    return (log_partition(emissions, transitions) - score).mean() / len(emissions)


@torch.no_grad()
def decode_sequence(emissions, transitions):
    scores = emissions[0].clone()
    scores[:, 2] = -10000.
    transitions = constrained(transitions)
    back = []
    for step in emissions[1:]:
        scores, previous = (scores[:, :, None] + transitions).max(dim=1)
        scores = scores + step
        back.append(previous)
    labels = [scores.argmax(-1)]
    roles = torch.arange(emissions.shape[1], device=emissions.device)
    for previous in reversed(back):
        labels.append(previous[roles, labels[-1]])
    return torch.stack(list(reversed(labels)))


def edit_sequence_loss(emissions, labels, transitions):
    """Unconstrained binary KEEP/DELETE chain; contiguous spans are learned, not snapped."""
    scores = emissions[0]
    gold = emissions[0, labels[0]]
    for i in range(1, len(emissions)):
        scores = torch.logsumexp(scores[:, None] + transitions, dim=0) + emissions[i]
        gold = gold + transitions[labels[i - 1], labels[i]] + emissions[i, labels[i]]
    return (torch.logsumexp(scores, dim=0) - gold) / len(emissions)


@torch.no_grad()
def decode_edits(emissions, transitions):
    scores, back = emissions[0], []
    for step in emissions[1:]:
        scores, previous = (scores[:, None] + transitions).max(dim=0)
        scores = scores + step
        back.append(previous)
    labels = [scores.argmax()]
    for previous in reversed(back):
        labels.append(previous[labels[-1]])
    return torch.stack(list(reversed(labels)))
