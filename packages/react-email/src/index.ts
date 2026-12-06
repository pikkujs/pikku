import { convert } from 'html-to-text'

// The components a project's emails import, and the only place they are imported from: react-email is an
// implementation detail, so it can be swapped without touching a project (`emailStyles` refuses a direct import).
// Named, not `export *`. Not exported on purpose: `Tailwind` and `render` are build-time (the plugin uses them),
// `CodeBlock` and `Markdown` pull in prismjs and marked, which no email here needs (Markdown is a candidate for
// the CMS emails work).
export {
  Body,
  Button,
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
  Preview,
  Row,
  Section,
  Text,
} from 'react-email'
export type {
  BodyProps,
  ButtonProps,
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
