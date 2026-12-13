use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Media {
    Book,
    Article,
    Newspaper,
    Image,
    Audio,
    Video,
    Map,
    Manuscript,
    Web,
    Reference,
    Dataset,
    #[default]
    Other,
}

impl Media {
    pub fn parse(s: &str) -> Option<Media> {
        Some(match s.trim().to_lowercase().as_str() {
            "book" => Media::Book,
            "article" => Media::Article,
            "newspaper" => Media::Newspaper,
            "image" => Media::Image,
            "audio" => Media::Audio,
            "video" => Media::Video,
            "map" => Media::Map,
            "manuscript" => Media::Manuscript,
            "web" => Media::Web,
            "reference" => Media::Reference,
            "dataset" => Media::Dataset,
            "other" => Media::Other,
            _ => return None,
        })
    }
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Factor {
    pub label: String,
    pub points: i32,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Trust {
    pub score: i32,
    pub tier: String,
    pub factors: Vec<Factor>,
    pub flags: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Kind {
    /// primary | likely_primary | secondary | tertiary | unclear
    pub label: String,
    pub confidence: f64,
    pub reasons: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Citations {
    pub mla: String,
    pub chicago: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Record {
    pub id: String,
    pub title: String,
    pub url: String,
    pub authors: Vec<String>,
    pub year: Option<i32>,
    pub date: Option<String>,
    pub publisher: Option<String>,
    pub container: Option<String>,
    pub description: Option<String>,
    pub media: Media,
    pub source: String,
    pub found_in: Vec<String>,
    pub doi: Option<String>,
    pub citations: Option<u32>,
    pub thumbnail: Option<String>,
    pub peer_reviewed: bool,
    pub raw_type: Option<String>,
    pub relevance: f64,
    pub score: f64,
    pub trust: Trust,
    pub kind: Kind,
    pub cite: Citations,
    #[serde(skip)]
    pub src_ranks: Vec<usize>,
}

fn lenient<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: std::str::FromStr,
{
    let s: Option<String> = Option::deserialize(d)?;
    Ok(s.and_then(|v| v.trim().parse::<T>().ok()))
}

/// Every non-text parameter is parsed leniently: junk is ignored, never a 400.
#[derive(Deserialize, Clone, Debug, Default)]
pub struct SearchParams {
    #[serde(default)]
    pub q: String,
    pub phrase: Option<String>,
    pub exclude: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    pub from: Option<i32>,
    #[serde(default, deserialize_with = "lenient")]
    pub to: Option<i32>,
    #[serde(default, deserialize_with = "lenient")]
    pub event_from: Option<i32>,
    #[serde(default, deserialize_with = "lenient")]
    pub event_to: Option<i32>,
    #[serde(default, deserialize_with = "lenient")]
    pub window: Option<i32>,
    pub kind: Option<String>,
    pub media: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    pub min_trust: Option<i32>,
    pub sources: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    pub per_source: Option<usize>,
    pub sort: Option<String>,
    #[serde(default, deserialize_with = "lenient")]
    pub include_undated: Option<bool>,
    #[serde(default, deserialize_with = "lenient")]
    pub limit: Option<usize>,
    #[serde(default, deserialize_with = "lenient")]
    pub fast: Option<bool>,
    #[serde(default, deserialize_with = "lenient")]
    pub prefer_primary: Option<bool>,
}

/// What a connector receives.
#[derive(Clone, Debug)]
pub struct ConnQuery {
    pub text: String,
    pub tokens: Vec<String>,
    pub from: Option<i32>,
    pub to: Option<i32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SourceStatus {
    pub id: String,
    pub name: String,
    pub ok: bool,
    pub count: usize,
    pub ms: u128,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Launch {
    pub name: String,
    pub url: String,
    pub note: String,
}

#[derive(Serialize, Debug)]
pub struct SearchResponse {
    pub query: String,
    pub took_ms: u128,
    pub total_raw: usize,
    pub total_unique: usize,
    pub returned: usize,
    pub sources: Vec<SourceStatus>,
    pub results: Vec<Record>,
    pub launch: Vec<Launch>,
    pub tips: Vec<String>,
    pub skipped_slow: Vec<String>,
}
