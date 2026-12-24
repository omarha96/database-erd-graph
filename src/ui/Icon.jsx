/* 24×24 line icon: a single path as `d`, or shapes as children. */
export default function Icon({ d, children }) {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true">{d ? <path d={d} /> : children}</svg>;
}

export const CLOSE = 'M6 6l12 12M18 6L6 18';
