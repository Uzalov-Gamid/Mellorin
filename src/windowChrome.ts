declare global {
  interface Window {
    __MELLORIN_MACOS__?: boolean
  }
}

// Installed by the macOS host before the first script in a local webview.
// Editors have their own native title bar. Browser previews never reserve space.
export const macWindow =
  typeof window !== 'undefined' &&
  window.__MELLORIN_MACOS__ === true &&
  !window.__MELLORIN_POSITION__?.task

// Tauri's nested drag region excludes buttons, inputs and other interactive elements.
export const windowDragRegion = macWindow ? 'deep' : undefined
