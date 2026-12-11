import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import lingui from "eslint-plugin-lingui";

// Lint config for the frontend, added after a hook placed below an early return
// shipped and broke the whole note view ("Rendered more hooks than during the
// previous render"). `react-hooks/rules-of-hooks` catches exactly that class,
// and nothing else in the toolchain does: `tsc` can't see it and a component
// without a unit test never exercises the render order.
//
// Deliberately narrow. This is a correctness net, NOT a style pass: there is no
// formatter in this repo, so a broad ruleset would bury the rules that catch
// bugs under hundreds of cosmetic findings nobody reads. Type-aware linting is
// off for the same reason — `pnpm build` already runs `tsc -b`.
//
// Run with `pnpm lint`.
export default tseslint.config(
  { ignores: ["dist", "src-tauri", "node_modules"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser, ...globals.es2022 },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // The reason this config exists.
      "react-hooks/rules-of-hooks": "error",
      // A warning, not an error: the codebase has deliberate suppressions where
      // a dep would re-run an effect that must not re-run, and each is commented.
      "react-hooks/exhaustive-deps": "warn",

      // `catch {}` on a best-effort path is an idiom here (a failed suggestion
      // fetch must never break a rename), so an empty block is intentional.
      "no-empty": ["error", { allowEmptyCatch: true }],
      // Off: it flags `let x = <default>` followed by branches that all assign,
      // which is a deliberate readability idiom here, not dead code.
      "no-useless-assignment": "off",
      // `_`-prefixed args are the convention for "required by the signature,
      // unused here".
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
    },
  },
  {
    // Interface text goes through Lingui, so every language has it. A
    // string the rule flags that no person reads (a key, a CSS value, a
    // command) gets its name or pattern added below, not a translation.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/mock*", "src/content/**", "src/locales/**"],
    plugins: { lingui },
    rules: {
      "lingui/no-unlocalized-strings": [
        "error",
        {
          ignore: [
            // One "word" not starting with a capital: keys, ids, CSS, paths.
            "^(?![A-Z])\\S+$",
            "^[A-Z0-9_:-]+$",
            // HTTP header examples.
            "^(Authorization|Bearer .*)$",
            // Crash diagnostics.
            "^\\s*Component stack:$",
            // No letters at all: separators, symbols, numbers.
            "^[^A-Za-z]*$",
            // Markdown table syntax shown as is.
            "^\\|( [a-z]+ \\|)+$",
            // Product and provider names.
            "^(Humla|Humla Cloud|Claude Code|Codex|Claude|Nemotron 3|Community-1|OpenAI|Anthropic|Deepgram|Groq|Ollama|LM Studio|GitHub Copilot|Copilot|Whisper|Nemotron|FluidAudio|Nova-3|Nova-2)( \\(.*\\))?$",
            // Tailwind/CSS class lists and values.
            "^(?=.*[-:/\\[#@%])[a-z0-9:/\\[\\]().%#@,_ -]+$",
          ],
          ignoreNames: [
            { regex: { pattern: "className|class$|style|color|variant|key$|id$|Id$|href|src|type|role|tone|kind|mode|icon|cmd|command|path|url|Url|mime|accept", flags: "i" } },
            { regex: { pattern: "^[A-Z0-9_]+$" } },
            "displayName",
            // Language names in their own language, and model prompts.
            "native",
            "english",
            "prompt_no",
            "prompt_en",
            "LANGUAGE_LABELS",
            // Month names matched against stored titles.
            "MONTHS",
            // Config snippets to copy.
            { regex: { pattern: "claudeCode|codex", flags: "i" } },
            "fill",
            "d",
            "viewBox",
            "transform",
            "inputMode",
            "autoComplete",
            "lang",
          ],
          ignoreFunctions: [
            "console.*",
            // Accelerator tokens for the backend.
            "mods.push",
            // What a failed follow-up write is logged as.
            "settle",
            "invoke",
            "listen",
            "emit",
            "*.setAttribute",
            "*.getAttribute",
            "*.querySelector",
            "*.querySelectorAll",
            "*.closest",
            "*.addEventListener",
            "*.removeEventListener",
            "*.getItem",
            "*.setItem",
            "*.includes",
            "*.startsWith",
            "*.endsWith",
            "*.split",
            "*.join",
            "*.replace",
            "*.match",
            "*.test",
            "*.getSetting",
            "*.setSetting",
            "writeSetting",
            "useLiveSetting",
            "navigate",
            "matchMedia",
            "new URL",
            "URLSearchParams",
            "RegExp",
            "Intl.*",
            "*.toLocaleDateString",
            "*.toLocaleTimeString",
            "*.toLocaleString",
            "document.*",
            "window.*",
          ],
        },
      ],
    },
  },
  {
    // Registries whose names are pinned to Rust, shown in their own language,
    // or sent to a model; their displayed text is translated where it renders.
    files: ["src/lib/providers.ts", "src/lib/palette.ts", "src/lib/locale.ts", "src/lib/presets.ts", "src/lib/noteSync.ts"],
    rules: { "lingui/no-unlocalized-strings": "off" },
  },
  {
    // Tests reach for `any` when stubbing IPC payloads, and asserting on a
    // non-null query result is the point of the assertion.
    files: ["src/**/*.test.{ts,tsx}", "src/test/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
);
