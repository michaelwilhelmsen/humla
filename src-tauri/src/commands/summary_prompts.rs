//! Custom summary-prompt CRUD commands. Thin wrappers over `db::*`, surfaced
//! to the frontend via `commands::summary_prompts_*` (re-exported from the
//! parent module).

use crate::interface_language::errors::ErrorText;
use crate::db;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn summary_prompts_list(
    state: State<AppState>,
) -> Result<Vec<db::SummaryPrompt>, String> {
    let conn = state.db.lock();
    let workspace = super::cloud::active_workspace(&conn);
    db::list_summary_prompts(&conn, &workspace).map_err(super::conn_command_err(&conn))
}

#[tauri::command]
pub fn summary_prompts_create(
    state: State<AppState>,
    name: String,
    content: String,
) -> Result<db::SummaryPrompt, String> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(ErrorText::PromptNameEmpty.get(crate::interface_language::for_state(&state)).into());
    }
    let prompt = {
        let conn = state.db.lock();
        let workspace = super::cloud::active_workspace(&conn);
        db::create_summary_prompt(&conn, trimmed_name, &content, &workspace).map_err(super::conn_command_err(&conn))?
    };
    state.sync.summary_prompt_upserted(&prompt.id);
    Ok(prompt)
}

#[tauri::command]
pub fn summary_prompts_update(
    state: State<AppState>,
    id: String,
    name: String,
    content: String,
) -> Result<db::SummaryPrompt, String> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(ErrorText::PromptNameEmpty.get(crate::interface_language::for_state(&state)).into());
    }
    let prompt = {
        let conn = state.db.lock();
        db::update_summary_prompt(&conn, &id, trimmed_name, &content).map_err(super::command_err(crate::interface_language::current(&conn)))?
    };
    state.sync.summary_prompt_upserted(&prompt.id);
    Ok(prompt)
}

#[tauri::command]
pub fn summary_prompts_delete(state: State<AppState>, id: String) -> Result<(), String> {
    {
        let conn = state.db.lock();
        db::delete_summary_prompt(&conn, &id).map_err(super::command_err(crate::interface_language::current(&conn)))?;
    }
    state.sync.summary_prompt_deleted(&id);
    Ok(())
}
