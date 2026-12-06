export interface IconButtonProps {
  /** Accessible label (also the tooltip). Required. */
  label: string;
  /**
   * The key that runs the same command anywhere in the window (`⇧⌘F`),
   * drawn in mono after the words in the label. Pass the same keys as
   * `aria-keyshortcuts`.
   */
  keys?: string;
  "aria-keyshortcuts"?: string;
  /** Outer hit target in px. Default 32; never below 28 on desktop. */
  size?: number;
  /** quiet: the text color beside it at rest, no fill until the pointer or the keyboard reaches it. */
  tone?: "neutral" | "accent" | "danger" | "ok" | "quiet";
  disabled?: boolean;
  /** Cannot be pressed for the reason its label gives: dimmed, still a Tab stop (aria-disabled), a press does nothing. */
  off?: boolean;
  /** The icon element (Lucide, currentColor). */
  children?: React.ReactNode;
  onClick?: () => void;
  /** When the button opens a menu (RowMenu's kebab). */
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
  /** -1 where its row opens it by a key of its own (a task board tile's Space opens its ⋯). */
  tabIndex?: number;
  style?: React.CSSProperties;
}
