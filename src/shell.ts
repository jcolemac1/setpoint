import type { ComponentChildren } from 'preact'

/** Hooks a host platform can fill in. The web build adds its sign-in screens, account card and install hint. */
export const shell: {
  auth?: () => ComponentChildren
  banner?: () => ComponentChildren
  you?: () => ComponentChildren
  welcome?: () => ComponentChildren
  web?: boolean
} = {}
