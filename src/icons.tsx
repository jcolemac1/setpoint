import { h } from 'preact'

type P = { size?: number; class?: string }
const S = (d: preact.ComponentChildren) => ({ size = 22, class: c }: P) =>
  <svg class={'ic ' + (c || '')} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{d}</svg>

export const ISun = S(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></>)
export const IBar = S(<><path d="M2.5 9v6M5.5 6.5v11M18.5 6.5v11M21.5 9v6M5.5 12h13" /></>)
export const IPlus = S(<path d="M12 5v14M5 12h14" />)
export const IFork = S(<><path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v5M9 3v5M16 21V3c2.5 1.2 3.5 4 3.5 7.5h-3.5" /></>)
export const IChart = S(<><path d="M3.5 20.5h17" /><path d="M5 16l4.5-5 4 3 6-7" /></>)
export const IUser = S(<><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c1.4-3.6 4.2-5.5 7.5-5.5s6.1 1.9 7.5 5.5" /></>)
export const ILeft = S(<path d="M15 5l-7 7 7 7" />)
export const IRight = S(<path d="M9 5l7 7-7 7" />)
export const IDown = S(<path d="M5 9l7 7 7-7" />)
export const ICheck = S(<path d="M4.5 12.5l5 5 10-11" />)
export const IX = S(<path d="M6 6l12 12M18 6L6 18" />)
export const ITimer = S(<><circle cx="12" cy="13.5" r="7.5" /><path d="M12 9.5v4l2.5 2M9.5 2.5h5" /></>)
export const IScale = S(<><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M8.5 9.5a5 5 0 0 1 7 0l-2.2 2.4M12 11.5l1.3-1.6" /></>)
export const ISpark = S(<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />)
export const ICamera = S(<><path d="M3.5 8.5a2 2 0 0 1 2-2h2l1.5-2.5h6L16.5 6.5h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="3.5" /></>)
export const ISearch = S(<><circle cx="11" cy="11" r="6.5" /><path d="M20.5 20.5l-4.8-4.8" /></>)
export const ITrash = S(<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />)
export const IMore = S(<><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></>)
export const IPlay = S(<path d="M7 4.5v15l12.5-7.5z" />)
export const IEdit = S(<path d="M15.5 4.5l4 4L9 19H5v-4zM13.5 6.5l4 4" />)
export const IRun = S(<><circle cx="14.5" cy="4.5" r="2" /><path d="M10 21l2.5-5.5L9.5 13l1.5-5 4 2 3 1M7 10l3.5-2M12.5 15.5l3 2.5v3" /></>)
export const IInfo = S(<><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.5" /></>)
export const ITrophy = S(<><path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0zM12 13.5V17M8 20.5h8M9.5 17h5v3.5h-5zM7.5 6H4.5a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4" /></>)
export const IShare = S(<path d="M12 3.5v11M8 7.5l4-4 4 4M7 11H5.5v9.5h13V11H17" />)
export const IUpload = S(<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4.5 15v4.5h15V15" />)
export const IDownload = S(<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M4.5 15v4.5h15V15" />)
export const IUndo = S(<path d="M9 7L4.5 11.5 9 16M5 11.5h9a5.5 5.5 0 0 1 0 11h-2" />)
export const INote = S(<path d="M5.5 3.5h9l4 4v13h-13zM14.5 3.5v4h4M8.5 12h7M8.5 16h5" />)
export const ISwap = S(<path d="M7 4.5L3.5 8 7 11.5M3.5 8h13M17 12.5l3.5 3.5-3.5 3.5M20.5 16h-13" />)
export const IStar = S(<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" />)
export const IWarn = S(<><path d="M12 4l9 16H3z" /><path d="M12 10v4.5M12 17.5v.5" /></>)
export const ISend = S(<path d="M4 12l16-8-6 16-2.5-6.5z" />)
void h
