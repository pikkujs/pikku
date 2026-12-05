---
type: decision
title: A class that cannot be known at build time fails the build
description: only literal class strings and choices between them are accepted, so cn() is refused, and a component that ignores style cannot be detected
tags: emails, vite, tailwind
---

# A class that cannot be known at build time fails the build

The plugin accepts a literal string, a template literal with no placeholders, and a conditional between those. Anything
else fails the build with the file and line: an assembled string, a helper such as `cn()` or `clsx()`, and a
`className` handed through from a prop. So does a class Tailwind does not know, or one that needs a stylesheet
(`hover:`, `md:`), because an inline style cannot express it. The alternative is a style that is silently missing in a
recipient's inbox.

An element with a `className` and a spread is refused for the same reason: JSX would let one `style` replace the other
without a word, and what a spread holds is only known when the email is sent. So is a `style` beside a `className` that
is not an object in braces.

One case is not detected. `className` on any element becomes `style` on that element, including a component of the
project's own. A component that declares a `className` prop but does not accept and forward `style` loses the classes
with no error. The components of `react-email` forward `style`; a project's own component has to do the same.

**What this rules out:** running class helpers at send time, and relying on a custom component's `className` prop.
