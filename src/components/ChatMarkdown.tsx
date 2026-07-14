'use client'

import ReactMarkdown from 'react-markdown'

// Compact markdown renderer for chat bubbles (Thoth's replies arrive as
// markdown — **bold**, lists, headings, `code`). react-markdown does not
// render raw HTML by default, so this is safe to feed model output.
// Spacing is tuned for small text-sm bubbles via Tailwind child selectors.
export function ChatMarkdown({ children }: { children: string }) {
  return (
    <div
      className="text-sm leading-relaxed break-words
        [&>*:first-child]:mt-0 [&>*:last-child]:mb-0
        [&_p]:my-2
        [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5
        [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5
        [&_li]:my-1
        [&_strong]:font-bold
        [&_em]:italic
        [&_h1]:text-base [&_h1]:font-bold [&_h1]:my-2
        [&_h2]:text-[15px] [&_h2]:font-bold [&_h2]:my-2
        [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:my-1.5
        [&_code]:bg-tmo-gray-100 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.85em]
        [&_pre]:bg-tmo-gray-100 [&_pre]:rounded-tmo-sm [&_pre]:p-3 [&_pre]:my-2 [&_pre]:overflow-x-auto
        [&_pre_code]:bg-transparent [&_pre_code]:p-0
        [&_a]:text-tmo-magenta [&_a]:underline
        [&_blockquote]:border-l-2 [&_blockquote]:border-tmo-gray-300 [&_blockquote]:pl-3 [&_blockquote]:text-tmo-gray-600"
    >
      <ReactMarkdown
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
