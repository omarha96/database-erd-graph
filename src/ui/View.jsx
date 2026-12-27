import { CLOSE } from './Icon.jsx';
import { IconButton } from './Button.jsx';

/* A surface in the split layout. With a `title` it gets the standard
   header: title, subtitle, actions and a close button. Put scrolling
   content in a ViewBody and controls below it in `footer`. */
export default function View({
  title, subtitle, actions, footer, onClose, closeLabel = 'Close', className, children, ...props
}) {
  return (
    <section className={`ui-view${className ? ` ${className}` : ''}`} {...props}>
      {title && (
        <header className="ui-view-header">
          <h2 title={title}>{title}</h2>
          {subtitle && <span className="ui-view-subtitle">{subtitle}</span>}
          <div className="ui-view-actions">
            {actions}
            {onClose && <IconButton label={closeLabel} icon={CLOSE} onClick={onClose} />}
          </div>
        </header>
      )}
      {children}
      {footer && <footer className="ui-view-footer">{footer}</footer>}
    </section>
  );
}

export function ViewBody({ className, ...props }) {
  return <div className={`ui-view-body${className ? ` ${className}` : ''}`} {...props} />;
}

/* Centered text for a view with nothing (yet) to show. */
export function ViewMessage(props) {
  return <div className="ui-view-message" {...props} />;
}
