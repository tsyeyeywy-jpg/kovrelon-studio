use regex::Regex;
use std::sync::LazyLock;
use url::Url;

pub const SITES: [(&str, &str); 4] = [
    ("На Урок", "https://naurok.com.ua/test/join"),
    ("Всеосвіта", "https://vseosvita.ua/go"),
    ("Google Classroom", "https://classroom.google.com/"),
    ("Google Forms", "https://forms.google.com/"),
];
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Site(String),
    App(&'static str),
    Type(String),
    Page(bool),
    Focus,
    Tests,
    File,
    Quiz,
    Ask(String),
}

pub fn link(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.len() > 4096
        || raw
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
    {
        return Err("Вставьте одну ссылку без пробелов".into());
    }
    let full = if raw.contains("://") {
        raw.to_owned()
    } else {
        format!("https://{raw}")
    };
    let u = Url::parse(&full).map_err(|_| "Проверьте адрес сайта")?;
    if !matches!(u.scheme(), "https" | "http")
        || u.host_str()
            .is_none_or(|h| !h.contains('.') && !h.contains(':') && h != "localhost")
        || !u.username().is_empty()
        || u.password().is_some()
    {
        return Err("Подходит адрес HTTP или HTTPS без имени и пароля".into());
    }
    Ok(u.into())
}
pub fn search(topic: &str, site: Option<usize>) -> String {
    let domain = match site {
        Some(0) => " site:naurok.com.ua/test",
        Some(1) => " site:vseosvita.ua/test",
        _ => "",
    };
    let mut u = Url::parse("https://www.google.com/search").unwrap();
    u.query_pairs_mut()
        .append_pair("q", &format!("{}{domain}", topic.trim()));
    u.into()
}
static VERB: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:(?:пожалуйста|будь ласка|please)[, ]+)?(открой|открыть|перейди|зайди|запусти|відкрий|open|launch|найди|знайди|поищи|search|прогони|run)\s+(?:мне\s+|мені\s+)?").unwrap()
});
static TEST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(тесты?|тести|автотесты|квиз|вікторин[уа]|quiz|tests?|pytest|vitest|jest)\b")
        .unwrap()
});
static CODE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(код[ау]?|проект\w*|проєкт\w*|project|npm|pytest|vitest|go test|cargo|dotnet|jest|unit|юнит|автотесты)\b").unwrap()
});
static SITE_NAMES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"(?i)\b(?:на\s*урок[еі]?|naurok)\b",
        r"(?i)\b(?:все\s*осв[іи]т[аеуіыи]|vseosvita)\b",
        r"(?i)\b(?:(?:google|гугл)\s*)?(?:classroom|клас+рум)\b",
        r"(?i)\b(?:google|гугл)\s*(?:forms?|форм[ауые])\b",
    ]
    .iter()
    .map(|s| Regex::new(s).unwrap())
    .collect()
});
fn ask(t: &str) -> Option<Action> {
    Some(Action::Ask(t.into()))
}
pub fn parse(raw: &str) -> Option<Action> {
    use Action::*;
    let t = raw.trim();
    let lower = t.to_lowercase();
    let l = lower.trim_end_matches(['.', '!']);
    if matches!(
        l,
        "прокрути вниз"
            | "листай вниз"
            | "прокрути вгору"
            | "прокрути вверх"
            | "scroll down"
            | "scroll up"
    ) {
        return Some(Page(l.ends_with("вниз") || l.ends_with("down")));
    }
    for v in ["напечатай ", "введи ", "введи текст ", "надрукуй ", "type "]
        .iter()
        .rev()
    {
        if l.starts_with(v) {
            return Some(Type(t[v.len()..].trim_matches(['«', '»', '"']).to_owned()));
        }
    }
    let caps = VERB.captures(t)?;
    let v = caps[1].to_lowercase();
    let rest = t[caps.get(0)?.end()..].trim();
    let low = rest.to_lowercase();
    let query = low.trim_end_matches(['.', '!']);
    let urls: Vec<_> = rest
        .split_whitespace()
        .map(|s| {
            s.trim_matches(['<', '>', '«', '»', '"', ',', ';'])
                .trim_end_matches('.')
        })
        .filter(|s| {
            let word = s.to_lowercase();
            let file = [".txt", ".md", ".docx", ".pdf", ".json", ".py", ".exe"]
                .iter()
                .any(|end| word.ends_with(end));
            s.contains("://") || (s.contains('.') && !file && link(s).is_ok())
        })
        .collect();
    if urls.len() > 1 {
        return ask("Укажите одну ссылку для открытия.");
    }
    if let Some(s) = urls.first() {
        return Some(link(s).map(Site).unwrap_or_else(Ask));
    }
    if TEST.is_match(query)
        && !SITE_NAMES.iter().any(|re| re.is_match(query))
        && (CODE.is_match(query)
            || matches!(query, "тесты" | "тести" | "tests")
                && matches!(v.as_str(), "run" | "прогони" | "запусти"))
    {
        return Some(Tests);
    }
    if TEST.is_match(query)
        && [
            "файл",
            "локальн",
            "документ",
            ".pdf",
            ".txt",
            ".json",
            ".docx",
            ".md",
        ]
        .iter()
        .any(|s| query.contains(s))
    {
        return Some(File);
    }
    let platforms: Vec<_> = SITE_NAMES
        .iter()
        .enumerate()
        .filter(|(_, re)| re.is_match(query))
        .collect();
    if platforms.len() > 1 {
        return ask("Уточните платформу или вставьте ссылку на конкретный тест.");
    }
    let site = platforms.first().map(|p| p.0);
    let find = matches!(v.as_str(), "найди" | "поищи" | "знайди" | "search");
    if find
        && (TEST.is_match(query)
            || site.is_some()
            || query.starts_with("в гугле ")
            || query.starts_with("в google "))
    {
        if query.contains("код") || query.chars().filter(char::is_ascii_digit).count() >= 5 {
            return ask("Для входа по коду откройте платформу и введите код на её странице.");
        }
        return Some(Site(search(rest, site)));
    }
    if let Some(i) = site {
        return Some(Site(SITES[i].1.into()));
    }
    if TEST.is_match(query) {
        return Some(Quiz);
    }
    match query {
        "блокнот" | "notepad" | "нотатник" => Some(App("notepad.exe")),
        "калькулятор" | "calculator" => Some(App("calc.exe")),
        "проводник" | "провідник" | "explorer" => Some(App("explorer.exe")),
        "браузер" | "гугл" | "google" => Some(Site("https://www.google.com/".into())),
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn languages() {
        for (s, i) in [
            ("Открой тест на НаУрок", 0),
            ("відкрий тест на Всеосвіті", 1),
            ("Запусти всеосвита", 1),
            ("open classroom", 2),
        ] {
            assert_eq!(parse(s), Some(Action::Site(SITES[i].1.into())))
        }
    }
    #[test]
    fn direct() {
        assert_eq!(
            parse("Открой тест в гугле https://Example.org/Q?a=AB&x=3#P"),
            Some(Action::Site("https://example.org/Q?a=AB&x=3#P".into()))
        );
        assert_eq!(
            parse("открой forms.gle/TeSt"),
            Some(Action::Site("https://forms.gle/TeSt".into()))
        )
    }
    #[test]
    fn intent() {
        assert_eq!(parse("Как открыть тест на На Урок?"), None);
        assert_eq!(parse("Не открывай тест"), None);
        assert_eq!(parse("запусти тесты проекта"), Some(Action::Tests));
        assert_eq!(parse("Открой тест из файла"), Some(Action::File));
        assert_eq!(parse("Открой тест"), Some(Action::Quiz))
    }
    #[test]
    fn reject() {
        for x in [
            "file:///C:/temp",
            "https://a:b@some.org/",
            "javascript:alert(0)",
            "abc",
            "https://a.b x",
        ] {
            assert!(link(x).is_err())
        }
        assert!(matches!(
            parse("открой https://one.org https://two.org"),
            Some(Action::Ask(_))
        ))
    }
}
