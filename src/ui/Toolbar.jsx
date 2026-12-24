import { IconButton } from './Button.jsx';

/* The bar of controls under the views. Groups are separated by a rule. On
   small screens each ToolbarLine is one horizontally scrollable row; on
   larger ones the lines flow together. */
export function Toolbar({ label, children }) {
  return <div className="ui-toolbar" role="group" aria-label={label}>{children}</div>;
}

export function ToolbarLine({ children }) {
  return <div className="ui-toolbar-line">{children}</div>;
}

export function ToolbarGroup({ label, children }) {
  return <div className="ui-toolbar-group" role="group" aria-label={label}>{children}</div>;
}

export function ToolbarButton({ label, tooltip = label, ...props }) {
  return <IconButton label={label} title={undefined} data-tooltip={tooltip} {...props} />;
}

/* A live value between two buttons, e.g. the zoom level. */
export function ToolbarValue(props) {
  return <span className="ui-toolbar-value" aria-live="polite" {...props} />;
}
