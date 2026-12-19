//! Small, allowlisted commands for the full desktop shell. Paths are picked by
//! the user here. The renderer cannot supply a local path or program to run.
use crate::{
    intent::{self, Action},
    study, worker,
};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    sync::mpsc,
};
fn dispatch(kind: &str) -> Result<Value, String> {
    match kind {
        "--resolve" => {
            let mut input = String::new();
            std::io::stdin()
                .take(16384)
                .read_to_string(&mut input)
                .map_err(|e| e.to_string())?;
            Ok(match intent::parse(&input) {
                Some(Action::Site(url)) => json!({"url":url}),
                Some(Action::Quiz) => json!({"page":"education"}),
                Some(Action::File) => json!({"page":"education","file":true}),
                Some(Action::Tests) => json!({"page":"projects"}),
                Some(Action::Ask(message)) => json!({"message":message}),
                _ => Value::Null,
            })
        }
        "--quiz" => {
            let Some(p) = rfd::FileDialog::new()
                .add_filter(
                    "Тесты и документы",
                    &["txt", "md", "tsv", "pdf", "docx", "json"],
                )
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            let t = study::read(&p)?;
            let questions = study::questions(&t)?;
            Ok(
                json!({"name":p.file_name().unwrap_or_default().to_string_lossy(),"questions":questions,"text":t.chars().take(12000).collect::<String>()}),
            )
        }
        "--tests" => {
            let Some(dir) = rfd::FileDialog::new()
                .set_title("Выберите папку доверенного проекта")
                .pick_folder()
            else {
                return Ok(Value::Null);
            };
            let runners = worker::runners(&dir);
            if runners.is_empty() {
                return Err("Команды тестирования не найдены. Выберите корень проекта.".into());
            }
            for runner in runners {
                let ok=rfd::MessageDialog::new().set_title("Запуск тестов проекта").set_description(format!("{}\n{}\n\nБудет выполнен код этого проекта с вашими правами. Продолжить только для доверенной папки?",dir.display(),runner.label()))
                    .set_buttons(rfd::MessageButtons::YesNoCancel).show();
                match ok {
                    rfd::MessageDialogResult::No => continue,
                    rfd::MessageDialogResult::Yes => {}
                    _ => return Ok(Value::Null),
                }
                let (tx, rx) = mpsc::channel();
                let result = worker::run(&dir, runner, &tx, &Default::default());
                let log = rx
                    .try_iter()
                    .filter_map(|v| {
                        if let worker::Event::Delta(t) = v {
                            Some(t)
                        } else {
                            None
                        }
                    })
                    .collect::<String>();
                return Ok(json!({"command":runner.label(),"log":log,"failure":result.err()}));
            }
            Ok(Value::Null)
        }
        _ => Err("Неизвестное действие".into()),
    }
}
pub fn run() -> bool {
    let Some(command) = std::env::args().nth(1) else {
        return false;
    };
    if !matches!(command.as_str(), "--resolve" | "--quiz" | "--tests") {
        return false;
    }
    let value = dispatch(&command).unwrap_or_else(|e| json!({"error":e}));
    let _ = std::io::stdout().write_all(value.to_string().as_bytes());
    true
}
