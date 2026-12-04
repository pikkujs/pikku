import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
} from '@tanstack/react-router'
import styles from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [{ charSet: 'utf-8' }, { title: 'Standalone SSR verifier' }],
    links: [{ rel: 'stylesheet', href: styles }],
  }),
  notFoundComponent: () => <p data-testid="not-found">no such page</p>,
  shellComponent: ({ children }) => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <nav>
          <Link to="/" data-testid="to-home">
            home
          </Link>
          <Link to="/api-loader" data-testid="to-api">
            api
          </Link>
          <Link to="/chunked" data-testid="to-chunked">
            chunked
          </Link>
          <Link to="/streaming" data-testid="to-streaming">
            streaming
          </Link>
          <Link to="/moved" data-testid="to-moved">
            moved
          </Link>
        </nav>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: () => <Outlet />,
})
