import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './Button';
import styles from './Sheet.module.css';

/**
 * Modal built on <dialog>: a bottom sheet on phones, a centered panel on wider screens.
 * Native focus trapping and Escape-to-close come with showModal().
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  /** Close by the X, Escape or the backdrop: slide out the way it came in, then tell the parent
   *  (which unmounts the sheet). A save that closes it from the parent stays instant. */
  const requestClose = () => {
    const dialog = ref.current;
    if (closing.current) return;
    if (!dialog || matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose();
    closing.current = true;
    const timing = { duration: 160, easing: 'ease-in', fill: 'forwards' } as const;
    dialog.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, pseudoElement: '::backdrop' });
    const out = matchMedia('(width >= 40rem)').matches
      ? [
          { transform: 'none', opacity: 1 },
          { transform: 'scale(0.97)', opacity: 0 },
        ]
      : [{ transform: 'none' }, { transform: 'translateY(100%)' }];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      closing.current = false;
      onClose();
    };
    dialog.animate(out, timing).finished.then(finish, finish);
    window.setTimeout(finish, 400); // in case the animation never finishes
  };

  return (
    <dialog
      ref={ref}
      className={styles.sheet}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself, outside the panel) closes.
        if (e.target === ref.current) requestClose();
      }}
      aria-labelledby="sheet-title"
    >
      {open && (
        <div className={styles.panel}>
          <header className={styles.header}>
            <h2 id="sheet-title" className={styles.title}>
              {title}
            </h2>
            <IconButton label="Close" onClick={requestClose}>
              <X />
            </IconButton>
          </header>
          <div className={styles.body}>{children}</div>
          {footer && <footer className={styles.footer}>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
