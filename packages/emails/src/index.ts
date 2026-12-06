import { convert } from 'html-to-text'

// Named, not `export *`: `Tailwind`, `render` and the preview tooling are build-time things, and a project's emails
// build bundles only what its emails use of these.
export {
  Body,
  Button,
  CodeBlock,
  CodeInline,
  Column,
  Container,
  Font,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Markdown,
  Preview,
  Row,
  Section,
  Text,
} from 'react-email'
export type {
  BodyProps,
  ButtonProps,
  CodeBlockProps,
  CodeInlineProps,
  ColumnProps,
  ContainerProps,
  FontProps,
  HeadProps,
  HeadingProps,
  HrProps,
  HtmlProps,
  ImgProps,
  LinkProps,
  MarkdownProps,
  PreviewProps,
  RowProps,
  SectionProps,
  TextProps,
} from 'react-email'

/**
 * The plain-text alternative of an email's HTML: no line wrapping, links
 * without brackets, headings in their own case, a `table[data-text=columns]`
 * as columns, images and anything marked `data-skip-in-text` left out.
 */
export const toText = (html: string): string =>
  convert(html, {
    wordwrap: false,
    selectors: [
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
      // keeps a row's cells apart in the plain text
      { selector: 'table[data-text=columns]', format: 'dataTable' },
      { selector: 'img', format: 'skip' },
      { selector: '[data-skip-in-text=true]', format: 'skip' },
      { selector: 'a', options: { linkBrackets: false } },
    ],
  })
