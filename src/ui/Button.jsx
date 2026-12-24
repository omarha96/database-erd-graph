import Icon from './Icon.jsx';

const cx = (...names) => names.filter(Boolean).join(' ');

/* Text button. variant: "primary" | "link" */
export function Button({ variant = 'primary', className, ...props }) {
  return <button type="button" className={cx('ui-button', variant, className)} {...props} />;
}

/* Square icon button. `label` names it for assistive tech and, unless a
   `title` is given, on hover. `icon` is an SVG path, or pass shapes as children. */
export function IconButton({ label, icon, active, className, children, title = label, ...props }) {
  return (
    <button type="button" className={cx('ui-icon-button', active && 'active', className)} aria-label={label} title={title} {...props}>
      <Icon d={icon}>{children}</Icon>
    </button>
  );
}
