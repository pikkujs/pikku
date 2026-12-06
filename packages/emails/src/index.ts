import { convert } from 'html-to-text'

export * from 'react-email'

/**
 * The plain-text alternative of an email's HTML: no line wrapping, links
 * without brackets, headings in their own case, images and anything marked
 * `data-skip-in-text` left out.
 */
export const toText = (html: string): string =>
  convert(html, {
    wordwrap: false,
    selectors: [
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
      { selector: 'img', format: 'skip' },
      { selector: '[data-skip-in-text=true]', format: 'skip' },
      { selector: 'a', options: { linkBrackets: false } },
    ],
  })
