use crate::interface_language::Locale;

/// The text file the recovery codes are saved in.
pub fn recovery_codes_file(locale: Locale, codes: &str) -> String {
    match locale {
        Locale::En => format!(
            "Humla recovery codes\n\nEach code signs you in once, when you can't use your authenticator app.\n\n{codes}\n"
        ),
        Locale::Nb => format!(
            "Gjenopprettingskoder for Humla\n\nHver kode logger deg inn én gang når du ikke kan bruke autentiseringsappen.\n\n{codes}\n"
        ),
        Locale::ZhHans => format!("Humla 恢复代码\n\n当你无法使用验证器 App 时，每个代码可用于登录一次。\n\n{codes}\n"),
    }
}
