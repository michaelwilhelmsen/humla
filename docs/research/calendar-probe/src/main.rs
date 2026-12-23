//! Throwaway probe for #289: does a signed, hardened-runtime app get
//! Calendar access in its own name through `objc2-event-kit` (§1), and how
//! often would each prompt rule have fired on a real calendar (§2)?
//!
//! `run.sh` builds it into `CalendarProbe.app` and launches it through
//! `open`, so macOS asks in the probe's name, not the terminal's. See
//! README.md for the steps.

// Off macOS only `report` is reachable; the rest is the EventKit side's.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

mod calendar_ids;
mod links;
#[macro_use]
mod logbook;
mod measures;
mod model;
mod report;
mod summary;
mod table;

#[cfg(target_os = "macos")]
mod eventkit;

use std::path::PathBuf;

const USAGE: &str = "\
usage: calendar-probe <command> [--out DIR]
  status                     authorization status for events
  request                    ask for full access, and time the answer
  scan [--days 28] [--refresh]
                             read the window, write events.csv and summary.txt
  watch [--secs 120]         log EKEventStoreChangedNotification arrivals
  report FILE [--off-calendar N] [--weeks W]
                             count the rules on a labelled events.csv
--out defaults to ~/calendar-probe";

#[derive(Debug, PartialEq)]
enum Command {
    Status,
    Request,
    Scan {
        days: u32,
        refresh: bool,
    },
    Watch {
        secs: u64,
    },
    Report {
        file: PathBuf,
        off_calendar: u32,
        weeks: Option<f64>,
    },
}

impl Command {
    fn name(&self) -> &'static str {
        match self {
            Command::Status => "status",
            Command::Request => "request",
            Command::Scan { .. } => "scan",
            Command::Watch { .. } => "watch",
            Command::Report { .. } => "report",
        }
    }
}

#[derive(Debug, PartialEq)]
struct Cli {
    command: Command,
    out: PathBuf,
}

fn default_out() -> PathBuf {
    // Not ~/Desktop: that folder is TCC-protected, and writing there would
    // add a Desktop-folder prompt to the one being tested.
    let home = std::env::var_os("HOME").map_or_else(|| PathBuf::from("."), PathBuf::from);
    home.join("calendar-probe")
}

fn parse(args: &[String]) -> Result<Cli, String> {
    let mut out = None;
    let mut days = 28;
    let mut refresh = false;
    let mut secs = 120;
    let mut off_calendar = 0;
    let mut weeks = None;
    let mut positional = Vec::new();
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        let mut value = |name: &str| {
            iter.next()
                .cloned()
                .ok_or_else(|| format!("{name} needs a value"))
        };
        match arg.as_str() {
            "--out" => out = Some(PathBuf::from(value("--out")?)),
            "--days" => {
                days = value("--days")?
                    .parse()
                    .map_err(|_| "--days takes a whole number")?
            }
            "--secs" => {
                secs = value("--secs")?
                    .parse()
                    .map_err(|_| "--secs takes a whole number")?
            }
            "--off-calendar" => {
                off_calendar = value("--off-calendar")?
                    .parse()
                    .map_err(|_| "--off-calendar takes a whole number")?
            }
            "--weeks" => {
                weeks = Some(
                    value("--weeks")?
                        .replace(',', ".")
                        .parse()
                        .map_err(|_| "--weeks takes a number")?,
                )
            }
            "--refresh" => refresh = true,
            "-h" | "--help" | "help" => return Err(String::new()),
            // Older macOS passes a process serial number to apps it launches.
            flag if flag.starts_with("-psn_") => {}
            flag if flag.starts_with("--") => return Err(format!("unknown option {flag}")),
            word => positional.push(word.to_string()),
        }
    }
    let mut positional = positional.into_iter();
    let command = match positional.next().as_deref() {
        Some("status") => Command::Status,
        Some("request") => Command::Request,
        Some("scan") => Command::Scan { days, refresh },
        Some("watch") => Command::Watch { secs },
        Some("report") => Command::Report {
            file: PathBuf::from(
                positional
                    .next()
                    .ok_or("report needs the labelled events.csv")?,
            ),
            off_calendar,
            weeks,
        },
        Some(other) => return Err(format!("unknown command {other}")),
        None => return Err(String::new()),
    };
    if let Some(extra) = positional.next() {
        return Err(format!("unexpected argument {extra}"));
    }
    if days == 0 || days > 365 {
        return Err("--days must be between 1 and 365".into());
    }
    Ok(Cli {
        command,
        out: out.unwrap_or_else(default_out),
    })
}

fn run(cli: &Cli) -> Result<(), String> {
    match &cli.command {
        Command::Report {
            file,
            off_calendar,
            weeks,
        } => {
            let text = report::run(file, *weeks, *off_calendar)?;
            say!("{text}");
            Ok(())
        }
        #[cfg(target_os = "macos")]
        Command::Status => eventkit::status_command(),
        #[cfg(target_os = "macos")]
        Command::Request => eventkit::request_command(),
        #[cfg(target_os = "macos")]
        Command::Scan { days, refresh } => eventkit::scan_command(*days, *refresh, &cli.out),
        #[cfg(target_os = "macos")]
        Command::Watch { secs } => eventkit::watch_command(*secs),
        #[cfg(not(target_os = "macos"))]
        other => Err(format!(
            "`{}` needs macOS and EventKit; only `report` runs here",
            other.name()
        )),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cli = match parse(&args) {
        Ok(cli) => cli,
        Err(message) => {
            if !message.is_empty() {
                eprintln!("{message}\n");
            }
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    };
    if let Err(e) = logbook::init(&cli.out, cli.command.name()) {
        eprintln!("{e}");
        std::process::exit(1);
    }
    if let Err(e) = run(&cli) {
        say!("error: {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn commands_parse() {
        let cli = parse(&args("scan --days 14 --refresh --out /tmp/x")).unwrap();
        assert_eq!(
            cli.command,
            Command::Scan {
                days: 14,
                refresh: true
            }
        );
        assert_eq!(cli.out, PathBuf::from("/tmp/x"));
        let cli = parse(&args("report labelled.csv --off-calendar 2 --weeks 4,5")).unwrap();
        assert_eq!(
            cli.command,
            Command::Report {
                file: "labelled.csv".into(),
                off_calendar: 2,
                weeks: Some(4.5)
            }
        );
        assert_eq!(
            parse(&args("-psn_0_12345 status")).unwrap().command,
            Command::Status
        );
        assert!(parse(&args("watch --secs")).is_err());
        assert!(parse(&args("scan --days 0")).is_err());
        assert!(parse(&args("report")).is_err());
        assert!(parse(&args("launch")).is_err());
        assert!(parse(&[]).is_err());
    }
}
