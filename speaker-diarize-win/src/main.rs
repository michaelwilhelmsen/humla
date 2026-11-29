//! Humla's `speaker-diarize` sidecar for Windows, a drop-in for the Swift one
//! in `speaker-diarize/`. Community-1 runs on sherpa-onnx (pyannote
//! segmentation 3.0, WeSpeaker ResNet34-LM embeddings, complete-linkage
//! clustering). Nemotron 3 has no Windows runtime: it reports as never
//! downloaded, and its download and diarize calls fail.

mod cli;
mod diarize;
mod models;
mod output;
mod segments;

use cli::{Command, Engine};
use std::path::Path;
use std::process::ExitCode;

const NEMOTRON_UNAVAILABLE: &str = "Nemotron 3 is not available on Windows";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = cli::parse(&args) else {
        eprintln!("{}", cli::USAGE);
        return ExitCode::from(2);
    };
    let dir = models::community1_dir(&models::models_root());

    match command {
        Command::Status(Engine::Community1) => output::line(&models::status(&dir)),
        Command::Status(Engine::Nemotron3) => output::line(&output::Status::missing()),
        Command::Delete(Engine::Community1) => {
            if let Err(e) = models::delete(&dir) {
                output::error(&format!("delete {}: {e}", dir.display()));
                return ExitCode::FAILURE;
            }
            output::line(&output::deleted(Some(&dir.to_string_lossy())));
        }
        Command::Delete(Engine::Nemotron3) => output::line(&output::deleted(None)),
        Command::Download(Engine::Community1) => {
            if let Err((step, e)) = models::download(&dir) {
                output::line(&output::failed(step.as_str()));
                eprintln!("download error: {e}");
                output::error(&e);
                return ExitCode::FAILURE;
            }
            output::line(&output::done());
        }
        Command::Download(Engine::Nemotron3) => {
            output::line(&output::failed("download"));
            output::error(NEMOTRON_UNAVAILABLE);
            return ExitCode::FAILURE;
        }
        Command::Diarize { engine: Engine::Nemotron3, .. } => {
            output::error(NEMOTRON_UNAVAILABLE);
            return ExitCode::FAILURE;
        }
        Command::Diarize { path, engine: Engine::Community1, num_speakers, threshold } => {
            match diarize::run(&dir, Path::new(&path), num_speakers, threshold) {
                Ok(segments) => output::line(&segments),
                Err(e) => {
                    output::error(&e);
                    return ExitCode::FAILURE;
                }
            }
        }
    }
    ExitCode::SUCCESS
}
