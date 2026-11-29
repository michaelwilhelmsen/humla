//   speaker-diarize <wav-path> [--engine community1|nemotron3] [--num-speakers N] [--threshold T]
//   speaker-diarize status|download|delete [--engine community1|nemotron3]

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Community1,
    Nemotron3,
}

impl Engine {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "community1" => Some(Engine::Community1),
            "nemotron3" => Some(Engine::Nemotron3),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Command {
    Status(Engine),
    Download(Engine),
    Delete(Engine),
    Diarize {
        path: String,
        engine: Engine,
        num_speakers: Option<u32>,
        threshold: Option<f64>,
    },
}

pub const USAGE: &str = "usage: speaker-diarize (<wav-path>|status|download|delete) [--engine community1|nemotron3] [--num-speakers N] [--threshold T]";

/// `args` excludes the program name. `None` is a usage error. Like the Swift
/// sidecar, a malformed `--num-speakers` or `--threshold` is ignored, while a
/// missing or unknown `--engine` value is not.
pub fn parse(args: &[String]) -> Option<Command> {
    let first = args.first()?;
    let engine = match flag_value(args, "--engine") {
        None if !args.iter().any(|a| a == "--engine") => Engine::Community1,
        None => return None,
        Some(v) => Engine::parse(v)?,
    };
    Some(match first.as_str() {
        "status" => Command::Status(engine),
        "download" => Command::Download(engine),
        "delete" => Command::Delete(engine),
        path => Command::Diarize {
            path: path.to_string(),
            engine,
            num_speakers: flag_value(args, "--num-speakers")
                .and_then(|v| v.parse::<i64>().ok())
                .filter(|n| *n > 0)
                .and_then(|n| u32::try_from(n).ok()),
            threshold: flag_value(args, "--threshold").and_then(|v| v.parse::<f64>().ok()),
        },
    })
}

fn flag_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    let i = args.iter().position(|a| a == flag)?;
    args.get(i + 1).map(String::as_str)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(args: &[&str]) -> Option<Command> {
        parse(&args.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn subcommands_default_to_community1() {
        assert_eq!(p(&["status"]), Some(Command::Status(Engine::Community1)));
        assert_eq!(p(&["download"]), Some(Command::Download(Engine::Community1)));
        assert_eq!(p(&["delete"]), Some(Command::Delete(Engine::Community1)));
    }

    #[test]
    fn subcommands_take_the_engine_the_app_passes() {
        assert_eq!(
            p(&["status", "--engine", "nemotron3"]),
            Some(Command::Status(Engine::Nemotron3))
        );
        assert_eq!(
            p(&["download", "--engine", "community1"]),
            Some(Command::Download(Engine::Community1))
        );
    }

    #[test]
    fn a_diarize_call_as_diarize_rs_builds_it() {
        assert_eq!(
            p(&["C:\\t\\mic-full.wav", "--engine", "community1", "--num-speakers", "3", "--threshold", "0.6"]),
            Some(Command::Diarize {
                path: "C:\\t\\mic-full.wav".into(),
                engine: Engine::Community1,
                num_speakers: Some(3),
                threshold: Some(0.6),
            })
        );
        assert_eq!(
            p(&["/t/sys.wav", "--engine", "nemotron3"]),
            Some(Command::Diarize {
                path: "/t/sys.wav".into(),
                engine: Engine::Nemotron3,
                num_speakers: None,
                threshold: None,
            })
        );
    }

    #[test]
    fn a_malformed_count_or_threshold_is_ignored() {
        for args in [
            vec!["/a.wav", "--num-speakers", "0"],
            vec!["/a.wav", "--num-speakers", "-2"],
            vec!["/a.wav", "--num-speakers", "x", "--threshold", "y"],
            vec!["/a.wav", "--num-speakers"],
        ] {
            match p(&args) {
                Some(Command::Diarize { num_speakers: None, threshold: None, .. }) => {}
                other => panic!("{args:?}: {other:?}"),
            }
        }
    }

    #[test]
    fn a_missing_or_unknown_engine_is_a_usage_error() {
        assert_eq!(p(&[]), None);
        assert_eq!(p(&["status", "--engine"]), None);
        assert_eq!(p(&["status", "--engine", "sortformer"]), None);
        assert_eq!(p(&["/a.wav", "--engine", "sherpa"]), None);
    }
}
