import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Package,
} from 'lucide-react';
import { getFileCategory } from '../lib/format.js';

const CATEGORY_STYLES = {
  video: {
    Icon: FileVideo,
    bg: 'bg-purple-500/15 border-purple-500/25',
    text: 'text-purple-400',
  },
  image: {
    Icon: FileImage,
    bg: 'bg-sky-500/15 border-sky-500/25',
    text: 'text-sky-400',
  },
  audio: {
    Icon: FileAudio,
    bg: 'bg-pink-500/15 border-pink-500/25',
    text: 'text-pink-400',
  },
  archive: {
    Icon: FileArchive,
    bg: 'bg-amber-500/15 border-amber-500/25',
    text: 'text-amber-400',
  },
  document: {
    Icon: FileText,
    bg: 'bg-blue-500/15 border-blue-500/25',
    text: 'text-blue-400',
  },
  code: {
    Icon: FileCode2,
    bg: 'bg-emerald-500/15 border-emerald-500/25',
    text: 'text-emerald-400',
  },
  app: {
    Icon: Package,
    bg: 'bg-indigo-500/15 border-indigo-500/25',
    text: 'text-indigo-400',
  },
  file: {
    Icon: File,
    bg: 'bg-slate-500/15 border-slate-500/25',
    text: 'text-slate-300',
  },
};

export default function FileIcon({ name, mimeType, size = 'md' }) {
  const category = getFileCategory(name, mimeType);
  const style = CATEGORY_STYLES[category] || CATEGORY_STYLES.file;
  const { Icon } = style;
  const boxClass =
    size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-10 w-10 rounded-xl';
  const iconClass = size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';

  return (
    <div
      className={`flex shrink-0 items-center justify-center border ${boxClass} ${style.bg} ${style.text}`}
    >
      <Icon className={iconClass} />
    </div>
  );
}
