use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Message {
    pub user: bool,
    pub text: String,
}
#[derive(Default, Serialize, Deserialize)]
pub struct Chat {
    pub title: String,
    pub messages: Vec<Message>,
    pub source: Option<String>,
}
#[derive(Serialize, Deserialize)]
pub struct Skill {
    pub name: String,
    pub prompt: String,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct State {
    pub model: String,
    pub level: usize,
    pub chats: Vec<Chat>,
    pub skills: Vec<Skill>,
    pub controls: bool,
    pub online: bool,
    pub tests: bool,
    pub size: f32,
}
impl Default for State {
    fn default() -> Self {
        Self{model:String::new(),level:0,chats:vec![],controls:true,online:true,tests:true,size:1.,
            skills:vec![
                Skill{name:"Tutor".into(),prompt:"Go through the study questions step by step and explain the principle with an example. Don't make up missing terms. At the end, give a task for self-test.".into(),enabled:false},
                Skill{name:"Code review".into(),prompt:"For the review, indicate specific errors, suggest minimal fixes and tests for verification. Distinguish between launch results and assumptions.".into(),enabled:false},
            ]}
    }
}
pub fn home() -> PathBuf {
    std::env::var_os("KOVRELON_NATIVE_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_else(|| ".".into()))
                .join("Kovrelon Studio")
                .join("Native")
        })
}
impl State {
    pub fn load() -> Result<Self, String> {
        let p = home().join("studio.json");
        if !p.exists() {
            return Ok(Self::default());
        }
        let mut s: Self = serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        s.level = s.level.min(4);
        s.size = s.size.clamp(0.85, 1.35);
        Ok(s)
    }
    pub fn save(&self) -> Result<(), String> {
        let dir = home();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join("studio.tmp");
        fs::write(&tmp, serde_json::to_vec(self).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        fs::rename(tmp, dir.join("studio.json")).map_err(|e| e.to_string())
    }
    pub fn import(&mut self, path: &Path) -> rusqlite::Result<usize> {
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let mut list = conn.prepare("SELECT id,title FROM conversations ORDER BY updated_at")?;
        let mut msgs=conn.prepare("SELECT role,content FROM messages WHERE conversation_id=?1 AND role IN ('user','assistant') AND content<>'' ORDER BY seq")?;
        let mut new = vec![];
        for row in list.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, title) = row?;
            if self.chats.iter().any(|c| c.source.as_ref() == Some(&id)) {
                continue;
            }
            let messages = msgs
                .query_map([&id], |r| {
                    Ok(Message {
                        user: r.get::<_, String>(0)? == "user",
                        text: r.get(1)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            if !messages.is_empty() {
                new.push(Chat {
                    title,
                    messages,
                    source: Some(id),
                })
            }
        }
        let n = new.len();
        self.chats.splice(0..0, new);
        Ok(n)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_once() {
        let path = std::env::temp_dir().join(format!("kov-native-test-{}.db", std::process::id()));
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("CREATE TABLE conversations(id,title,updated_at); INSERT INTO conversations VALUES('a','Чат',42); CREATE TABLE messages(conversation_id,seq,role,content); INSERT INTO messages VALUES('a',1,'user','Привет');").unwrap();
        drop(conn);
        let mut s = State::default();
        assert_eq!(s.import(&path).unwrap(), 1);
        assert_eq!(s.import(&path).unwrap(), 0);
        assert_eq!(s.chats[0].messages[0].text, "Привет");
        fs::remove_file(path).unwrap();
    }
}
