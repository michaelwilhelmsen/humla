import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { preprocessSingleDollarMath } from "../lib/markdownMath";

const REMARK_PLUGINS = [remarkGfm, [remarkMath, { singleDollarTextMath: false }]] as const;
const REHYPE_PLUGINS = [rehypeKatex] as const;

export const Markdown = memo(function Markdown({ source }: { source: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS as unknown as Parameters<typeof ReactMarkdown>[0]["remarkPlugins"]}
      rehypePlugins={REHYPE_PLUGINS as unknown as Parameters<typeof ReactMarkdown>[0]["rehypePlugins"]}
    >
      {preprocessSingleDollarMath(source)}
    </ReactMarkdown>
  );
});
