import {
  createIcons, AudioWaveform, Search, RefreshCw, ImageOff, FileX2, X, Save, Upload, Trash2,
  Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, FileText, Image, Mic2, ArrowLeft, Check,
  ListPlus, ListMusic, Maximize2, ChevronDown, ArrowUp, ArrowDown, Pencil, Plus, Menu, Library, Disc3, Users, Shuffle, Repeat, Repeat1, ListX, SquareCheck, FolderOpen, Sparkles, ListOrdered, SlidersVertical, ListStart, ListEnd, Tags, CopyCheck,
  TextCursorInput, Timer, Ellipsis, Settings,
} from 'lucide';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const DEFAULT_COVER = `${import.meta.env.BASE_URL}default-cover.svg`;

export const renderIcons = () => createIcons({
  icons: {
    AudioWaveform, Search, RefreshCw, ImageOff, FileX2, X, Save, Upload, Trash2,
    Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, FileText, Image, Mic2, ArrowLeft, Check,
    ListPlus, ListMusic, Maximize2, ChevronDown, ArrowUp, ArrowDown, Pencil, Plus, Menu, Library, Disc3, Users, Shuffle, Repeat, Repeat1, ListX, SquareCheck, FolderOpen, Sparkles, ListOrdered, SlidersVertical, ListStart, ListEnd, Tags, CopyCheck,
  TextCursorInput, Timer, Ellipsis, Settings,
  },
});

export function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'border-red-400/40 bg-red-950' : 'border-blue-400/30 bg-surface-2'}`;
  el.textContent = message; // textContent: los tags nunca se interpretan como HTML
  $('#toasts').append(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 2500);
}
