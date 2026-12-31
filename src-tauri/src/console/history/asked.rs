//! When the user asked something, from the list of prompts that both agents
//! keep for their own input line.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::io::BufReader;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use chrono::{DateTime, NaiveDate, TimeDelta, TimeZone};
use serde::Deserialize;

use super::lines::{each_line, Cursor, Since};
use super::{claude, DayCount};

const DAYS: i64 = 26 * 7;

/// A line of the list. Claude Code writes the first four, Codex the last three.
#[derive(Deserialize)]
struct Line<'a> {
    #[serde(borrow, default)]
    display: Cow<'a, str>,
    #[serde(default)]
    timestamp: u64,
    #[serde(borrow, default)]
    project: Cow<'a, str>,
    #[serde(borrow, default, rename = "sessionId")]
    session: Cow<'a, str>,
    #[serde(borrow, default)]
    session_id: Cow<'a, str>,
    /// In seconds.
    #[serde(default)]
    ts: u64,
}

/// `history.jsonl` of one agent. It only grows.
#[derive(Default)]
pub struct Asked {
    cursor: Cursor,
    by_session: HashMap<String, Vec<u64>>,
    /// By the folder the session was started in. Codex does not write it down.
    by_project: HashMap<PathBuf, Vec<u64>>,
}

impl Asked {
    /// Reads what is new. A list that is not there or fails halfway counts for
    /// as far as it was read.
    pub fn read_on(&mut self, path: &Path) {
        let file = match self.cursor.open(path) {
            Ok(Since::Grown(file)) => file,
            Ok(Since::New(file)) => {
                self.by_session.clear();
                self.by_project.clear();
                file
            }
            Ok(Since::Same) | Err(_) => return,
        };
        let mut input = BufReader::with_capacity(256 * 1024, file);
        let read = each_line(&mut input, |line| {
            if let Ok(line) = serde_json::from_slice::<Line>(line) {
                self.add(line);
            }
            ControlFlow::Continue(())
        });
        match read {
            Ok(bytes) => self.cursor.at += bytes,
            Err(_) => self.cursor = Cursor::default(),
        }
    }

    fn add(&mut self, line: Line) {
        if !line.session_id.is_empty() {
            self.by_session
                .entry(line.session_id.into())
                .or_default()
                .push(line.ts * 1000);
        } else if claude::asks(&line.display) {
            self.by_session
                .entry(line.session.into())
                .or_default()
                .push(line.timestamp);
            let project = PathBuf::from(line.project.as_ref());
            self.by_project
                .entry(project)
                .or_default()
                .push(line.timestamp);
        }
    }

    pub fn in_session(&self, id: &str) -> Option<&Vec<u64>> {
        self.by_session.get(id)
    }

    pub fn in_projects<'a>(
        &'a self,
        ours: impl Fn(&Path) -> bool + 'a,
    ) -> impl Iterator<Item = u64> + 'a {
        let times = self
            .by_project
            .iter()
            .filter(move |(project, _)| ours(project));
        times.flat_map(|(_, times)| times.iter().copied())
    }
}

/// How many of `times` fall on each day of the last half year, oldest first.
/// Days are those of the calendar where `now` is.
pub fn by_day<Tz: TimeZone>(times: impl Iterator<Item = u64>, now: &DateTime<Tz>) -> Vec<DayCount> {
    let oldest = now.date_naive() - TimeDelta::days(DAYS - 1);
    let mut days: BTreeMap<NaiveDate, u64> = BTreeMap::new();
    for time in times {
        let Some(time) = DateTime::from_timestamp_millis(time as i64) else {
            continue;
        };
        let day = time.with_timezone(&now.timezone()).date_naive();
        if day >= oldest {
            *days.entry(day).or_default() += 1;
        }
    }
    days.into_iter()
        .map(|(day, prompts)| DayCount {
            day: day.to_string(),
            prompts,
        })
        .collect()
}
