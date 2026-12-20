use serde_json::Value;
use std::{fs, io::Read, path::Path};

pub fn read(path: &Path) -> Result<String, String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > 20 * 1024 * 1024 {
        return Err("Maximum file size 20 MB".into());
    }
    let txt = match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "pdf" => pdf_extract::extract_text(path).map_err(|e| e.to_string())?,
        "docx" => {
            let mut z = zip::ZipArchive::new(fs::File::open(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            let mut xml = String::new();
            z.by_name("word/document.xml")
                .map_err(|e| e.to_string())?
                .take(16_000_001)
                .read_to_string(&mut xml)
                .map_err(|e| e.to_string())?;
            if xml.len() > 16_000_000 {
                return Err("The document is too big".into());
            }
            use quick_xml::{Reader, events::Event};
            let mut reader = Reader::from_str(&xml);
            let mut text = String::new();
            loop {
                match reader.read_event().map_err(|e| e.to_string())? {
                    Event::Text(t) => text.push_str(&t.unescape().map_err(|e| e.to_string())?),
                    Event::End(e) if e.local_name().as_ref() == b"p" => text.push('\n'),
                    Event::Empty(e) if e.local_name().as_ref() == b"br" => text.push('\n'),
                    Event::Eof => break,
                    _ => {}
                }
            }
            text
        }
        _ => fs::read_to_string(path).map_err(|_| "Requires UTF-8, PDF or DOCX text file")?,
    };
    let t = txt.trim_start_matches('\u{feff}').trim();
    if t.is_empty() {
        return Err("There is no text in the file. The scan requires recognition.".into());
    }
    if t.len() > 2_000_000 {
        return Err("The document contains more than 2 MB of text. Divide it into parts.".into());
    }
    Ok(t.into())
}

#[derive(Default, Debug, serde::Serialize)]
pub struct Question {
    pub prompt: String,
    pub choices: Vec<String>,
    pub answer: String,
    pub given: String,
}
impl Question {
    pub fn correct(&self) -> bool {
        let norm = |s: &str| {
            s.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase()
        };
        norm(&self.answer) == norm(&self.given)
    }
}
pub fn questions(text: &str) -> Result<Vec<Question>, String> {
    let mut out = Vec::new();
    let t = text.trim();
    if t.starts_with(['[', '{']) {
        let doc: Value = serde_json::from_str(t).map_err(|e| e.to_string())?;
        let list = doc
            .get("questions")
            .unwrap_or(&doc)
            .as_array()
            .ok_or("We need an array of questions")?;
        for (i, q) in list.iter().enumerate() {
            let error = || format!("Check the text, options and question key No. {}", i + 1);
            let prompt = q
                .get("prompt")
                .or(q.get("question"))
                .and_then(Value::as_str)
                .ok_or_else(error)?
                .trim();
            let answer = q.get("answer").ok_or_else(error)?;
            let mut choices = vec![];
            let mut key = match answer {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => if *b { "Yes" } else { "No" }.into(),
                _ => return Err(error()),
            };
            if let Some(arr) = q.get("choices").and_then(Value::as_array) {
                if !(2..=12).contains(&arr.len()) {
                    return Err(error());
                }
                let mut index = answer.as_u64().map(|n| n as usize);
                for (j, c) in arr.iter().enumerate() {
                    let option = c
                        .get("text")
                        .unwrap_or(c)
                        .as_str()
                        .ok_or_else(error)?
                        .trim()
                        .to_owned();
                    if option.is_empty() || choices.contains(&option) {
                        return Err(error());
                    }
                    if c.get("id") == Some(answer) {
                        index = Some(j)
                    }
                    choices.push(option);
                }
                if let Some(j) = index {
                    key = choices.get(j).ok_or_else(error)?.clone()
                }
                if !choices.contains(&key) {
                    return Err(error());
                }
            } else if answer.is_boolean() {
                choices = vec!["Yes".into(), "No".into()]
            }
            if key.is_empty() || prompt.is_empty() {
                return Err(error());
            }
            out.push(Question {
                prompt: prompt.into(),
                answer: key,
                choices,
                ..Default::default()
            });
        }
    } else {
        for line in t.lines().filter(|l| !l.trim().is_empty()) {
            let Some((q, a)) = line.split_once("::").or_else(|| line.split_once('\t')) else {
                return Ok(vec![]);
            };
            if q.trim().is_empty() || a.trim().is_empty() {
                return Err("After :: indicate the answer for verification".into());
            }
            out.push(Question {
                prompt: q.trim().into(),
                answer: a.trim().into(),
                ..Default::default()
            });
        }
    }
    if out.len() > 200 {
        return Err("Up to 200 questions at a time".into());
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats() {
        let mut q = questions("Столица? :: Київ\n2+2 :: 4").unwrap();
        q[0].given = "  київ ".into();
        assert!(q[0].correct());
        let q=questions(r#"{"questions":[{"prompt":"A","choices":["Да","Нет"],"answer":0},{"prompt":"B","choices":[{"id":"a","text":"Первый"},"Второй"],"answer":"a"}]}"#).unwrap();
        assert_eq!(q[0].answer, "Да");
        assert_eq!(q[1].answer, "Первый");
        assert!(questions(r#"[{"prompt":"X","choices":["a","b"],"answer":2}]"#).is_err());
        assert!(questions("Учебный материал").unwrap().is_empty());
    }
}
