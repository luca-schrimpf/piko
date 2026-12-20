import { icons, type LucideProps } from 'lucide-react'

/** Lucide icon by name ("calendar", "globe", "folder-open" or "FolderOpen"), replacing SF Symbols. */
export function Icon({ name, size = 16, ...rest }: { name: string } & LucideProps): React.JSX.Element | null {
  const key = name.split(/[-_.\s]/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('') as keyof typeof icons
  // Names lucide renamed in newer versions ("trash-2" → Trash, "triangle-alert" → TriangleExclamationPoint).
  const renamed = (key.replace('Alert', 'ExclamationPoint').replace(/2$/, '')) as keyof typeof icons
  const C = icons[key] ?? icons[renamed] ?? icons.Circle
  return <C size={size} strokeWidth={1.75} {...rest} />
}
