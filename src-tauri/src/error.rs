use serde::Serialize;

/// Errors returned by commands. Serialized to the frontend as `{ code, message }`.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("file error: {0}")]
    Io(#[from] std::io::Error),
    #[error("data format error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Validation(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error(
        "this database was created by a newer version of EduDesk (schema v{found}; this version supports up to v{supported}). \
         Update EduDesk to open it — nothing was changed."
    )]
    NewerSchema { found: i64, supported: i64 },
    #[error("the database is not available: {0}")]
    Unavailable(String),
    #[error("changes cannot be saved because the database is read-only: {0}")]
    ReadOnly(String),
    /// A network lookup could not reach the server (no connection, time-out).
    #[error("{0}")]
    Offline(String),
    /// The AI gateway refused or failed a request; the code says why (see `ai::AiError`).
    #[error("{1}")]
    Ai(&'static str, String),
    /// Someone else saved the same thing first (the window reloads it).
    #[error("{0}")]
    Conflict(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Db(_) => "db",
            AppError::Io(_) => "io",
            AppError::Json(_) => "json",
            AppError::Validation(_) => "validation",
            AppError::NotFound(_) => "not_found",
            AppError::NewerSchema { .. } => "newer_schema",
            AppError::Unavailable(_) => "unavailable",
            AppError::ReadOnly(_) => "read_only",
            AppError::Offline(_) => "offline",
            AppError::Ai(code, _) => code,
            AppError::Conflict(_) => "conflict",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut s = serializer.serialize_struct("AppError", 2)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.to_string())?;
        s.end()
    }
}

/// Writing or reading a zip file (backup archives).
impl From<zip::result::ZipError> for AppError {
    fn from(e: zip::result::ZipError) -> Self {
        match e {
            zip::result::ZipError::Io(io) => AppError::Io(io),
            other => AppError::Validation(format!("zip file error: {other}")),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

pub fn invalid<T>(msg: impl Into<String>) -> AppResult<T> {
    Err(AppError::Validation(msg.into()))
}
