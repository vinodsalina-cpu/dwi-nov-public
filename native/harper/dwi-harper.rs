// Compiled as a native binary inside the pinned, patched harper-wasm crate.
// This calls its Rust API directly and uses neither JS bindings nor a WASM VM.
#[cfg(feature = "export-curated")]
fn main() -> std::io::Result<()> {
    let output = std::env::args_os().nth(1).expect("dictionary output path");
    std::fs::write(output, harper_wasm::export_curated_dictionary())
}

#[cfg(feature = "packed-curated")]
mod worker {
    use harper_wasm::{Dialect, Language, Lint, Linter, SuggestionKind};
    use serde::{Deserialize, Serialize};
    use std::io::{self, BufRead, Write};

    #[derive(Serialize)]
    struct Finding {
        start: usize,
        end: usize,
        kind: String,
        message: String,
        suggestions: Vec<Edit>,
    }

    #[derive(Serialize)]
    struct Edit {
        start: usize,
        end: usize,
        replacement: String,
        #[serde(rename = "contextScore", skip_serializing_if = "Option::is_none")]
        context_score: Option<f32>,
    }

    #[derive(Deserialize)]
    struct Scores {
        #[serde(default)]
        context_scores: Vec<Option<f32>>,
    }

    fn finding(lint: Lint) -> Finding {
        let span = lint.span();
        let kind = lint.lint_kind();
        let scores = if kind == "Spelling" && lint.suggestion_count() > 1 {
            serde_json::from_str::<Scores>(&lint.to_json()).expect("Harper lint JSON").context_scores
        } else {
            Vec::new()
        };
        let suggestions = lint.suggestions().into_iter().enumerate().map(|(index, suggestion)| Edit {
            start: if matches!(suggestion.kind(), SuggestionKind::InsertAfter) { span.end } else { span.start },
            end: span.end,
            replacement: suggestion.get_replacement_text(),
            context_score: scores.get(index).copied().flatten(),
        }).collect();
        Finding { start: span.start, end: span.end, kind, message: lint.message(), suggestions }
    }

    pub fn run() -> io::Result<()> {
        let mut linter = Linter::new(Dialect::British);
        let mut stdout = io::BufWriter::new(io::stdout().lock());
        for line in io::stdin().lock().lines() {
            let text = serde_json::from_str::<String>(&line?)?;
            let findings: Vec<_> = linter.lint(text, Language::Markdown, false, None, true, false)
                .into_iter().map(finding).collect();
            serde_json::to_writer(&mut stdout, &findings)?;
            stdout.write_all(b"\n")?;
            stdout.flush()?;
        }
        Ok(())
    }
}

#[cfg(feature = "packed-curated")]
fn main() -> std::io::Result<()> {
    worker::run()
}
