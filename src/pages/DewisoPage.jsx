import React, { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { dewisoAPI } from '../services/api';
import Alert from '../components/Alert';
import TutorialVideoButton from '../components/TutorialVideoButton';
import { useTheme } from '../context/ThemeContext';
import { Sparkles, X, Loader2, Trash2 } from 'lucide-react';
import {
  buildFullHtml,
  buildOwnHtmlFullHtml,
  CHECKILA_TEMPLATES,
  TWO_IMAGE_TEMPLATES,
  THREE_IMAGE_TEMPLATES,
} from '../utils/dewisoTemplates';

/* ─────────────────────────────────────────────────────────────────────────────
   DEFAULT HTML TEMPLATE
───────────────────────────────────────────────────────────────────────────── */
// NOTE: No inline style="background:..." on title/copyright — colors come from CSS vars injected by buildFullHtml
const ONE_COL_BODY = `
<div id="title-part" class="py-3">
<div class="container"><div class="row"><div class="col-12">
<h1 class="primary-text-color">Insert item title here (click on text)</h1>
</div></div></div></div>
<div id="description-container" class="secondary-color-bg pb-3 pt-4">
<div class="container"><div class="row">
<div id="image-gallery" class="col-12 mb-4">
<img class="img-fluid" src="https://i.postimg.cc/7Z6XLxbS/default-image-1.png" alt="Product Image" title="Product Image" />
</div>
<div id="description-part" class="col-12 secondary-color-text">
<p>Carefully describe your item. Focus on benefits, not features! Hold your readers attention by limiting all paragraphs to three sentences or less. Your description doesn't need a thousand words.</p>
<br/>
<p><strong>Features and further details</strong></p>
<ul>
<li><strong>Additional Features:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
<li><strong>Details:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
<li><strong>Package Includes:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
</ul>
</div></div></div></div>
<div id="copyright-part" class="py-3">
<div class="container primary-text-color" style="font-size:90%;">
<div>Free ebay template editor by <b>checkila.com</b></div>
</div></div>`;

const TWO_COL_BODY = `
<div id="title-part" class="py-3">
<div class="container"><div class="row"><div class="col-12">
<h1 class="primary-text-color">Insert item title here (click on text)</h1>
</div></div></div></div>
<div id="description-container" class="secondary-color-bg pb-3 pt-4">
<div class="container"><div class="row">
<div id="image-gallery" class="col-12 col-md-6 mb-4">
<img class="img-fluid" src="https://i.postimg.cc/7Z6XLxbS/default-image-1.png" alt="Product Image" title="Product Image" />
</div>
<div id="description-part" class="col-12 col-md-6 secondary-color-text">
<p>Carefully describe your item. Focus on benefits, not features! Hold your readers attention by limiting all paragraphs to three sentences or less.</p>
<br/>
<p><strong>Features and further details</strong></p>
<ul>
<li><strong>Additional Features:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
<li><strong>Details:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
<li><strong>Package Includes:</strong> Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</li>
</ul>
</div></div></div></div>
<div id="copyright-part" class="py-3">
<div class="container primary-text-color" style="font-size:90%;">
<div>Free ebay template editor by <b>checkila.com</b></div>
</div></div>`;

const AWESOME_DEFAULT_HTML = ONE_COL_BODY; // kept for backward compat

/* ─────────────────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────────────────── */
function extractEditableHtml(html) {
  const source = String(html || '').trim();
  if (!source) return '';
  if (/<html[\s>]/i.test(source)) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(source, 'text/html');
    return doc.body?.innerHTML?.trim() || '';
  }
  return source;
}

// Pulls the styling out of an uploaded full HTML file's own <head> so it
// survives being spliced into our managed document (see buildOwnHtmlFullHtml).
// Only <style> and stylesheet <link> tags are kept — a <script>, <base> or
// duplicate charset/viewport <meta> from someone else's page has no business
// running inside ours, and <title> has nowhere relevant to go.
function extractHeadExtra(html) {
  const source = String(html || '').trim();
  if (!source || !/<html[\s>]/i.test(source)) return '';
  try {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const keep = Array.from(doc.head?.querySelectorAll('style, link[rel="stylesheet"]') || []);
    return keep.map((el) => el.outerHTML).join('\n');
  } catch {
    return '';
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   FLOATING TOOLBAR COMPONENT
   This is the key fix — toolbar stays above the preview iframe/div and uses
   document.execCommand on the iframe's document so focus never leaves.
───────────────────────────────────────────────────────────────────────────── */
const FONT_SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '36px', '48px'];
const FONT_FAMILIES = [
  'system-ui, -apple-system, sans-serif',
  'Georgia, serif',
  'Courier New, monospace',
  'Arial, sans-serif',
  'Trebuchet MS, sans-serif',
  'Impact, sans-serif',
];

function FloatingToolbar({ iframeRef }) {
  const { t } = useTranslation('common');
  const [activeFormats, setActiveFormats] = useState({});
  const [fontSize, setFontSize] = useState('18px');
  const [fontFamily, setFontFamily] = useState('system-ui, -apple-system, sans-serif');
  const [textColor, setTextColor] = useState('#000000');
  const [bgColor, setBgColor] = useState('#ffff00');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const savedSelectionRef = useRef(null);

  // Get the iframe's document
  const getIframeDoc = useCallback(() => {
    return iframeRef.current?.contentDocument || iframeRef.current?.contentWindow?.document;
  }, [iframeRef]);

  // Save selection before toolbar interaction
  const saveSelection = useCallback(() => {
    const doc = getIframeDoc();
    if (!doc) return;
    const sel = doc.getSelection();
    if (sel && sel.rangeCount > 0) {
      savedSelectionRef.current = sel.getRangeAt(0).cloneRange();
    }
  }, [getIframeDoc]);

  // Restore selection after toolbar interaction
  const restoreSelection = useCallback(() => {
    const doc = getIframeDoc();
    if (!doc || !savedSelectionRef.current) return;
    const sel = doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedSelectionRef.current);
  }, [getIframeDoc]);

  // Execute formatting command in iframe
  const execCmd = useCallback((cmd, value = null) => {
    const doc = getIframeDoc();
    if (!doc) return;
    restoreSelection();
    doc.execCommand(cmd, false, value);
    // Keep focus in iframe
    iframeRef.current?.contentWindow?.focus();
    updateActiveFormats();
  }, [getIframeDoc, restoreSelection, iframeRef]);

  const updateActiveFormats = useCallback(() => {
    const doc = getIframeDoc();
    if (!doc) return;
    setActiveFormats({
      bold: doc.queryCommandState('bold'),
      italic: doc.queryCommandState('italic'),
      underline: doc.queryCommandState('underline'),
      strikeThrough: doc.queryCommandState('strikeThrough'),
      justifyLeft: doc.queryCommandState('justifyLeft'),
      justifyCenter: doc.queryCommandState('justifyCenter'),
      justifyRight: doc.queryCommandState('justifyRight'),
      insertOrderedList: doc.queryCommandState('insertOrderedList'),
      insertUnorderedList: doc.queryCommandState('insertUnorderedList'),
    });
  }, [getIframeDoc]);

  // Listen for selection changes inside iframe
  useEffect(() => {
    const doc = getIframeDoc();
    if (!doc) return;
    const handler = () => { saveSelection(); updateActiveFormats(); };
    doc.addEventListener('selectionchange', handler);
    return () => doc.removeEventListener('selectionchange', handler);
  }, [getIframeDoc, saveSelection, updateActiveFormats]);

  // Separate ref to capture the selection right when the user opens the dropdown
  const pendingRangeRef = useRef(null);

  const captureRangeForSelect = useCallback(() => {
    const doc = getIframeDoc();
    if (!doc) return;
    const sel = doc.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed) {
      pendingRangeRef.current = sel.getRangeAt(0).cloneRange();
    } else if (savedSelectionRef.current && !savedSelectionRef.current.collapsed) {
      pendingRangeRef.current = savedSelectionRef.current.cloneRange();
    } else {
      pendingRangeRef.current = null;
    }
  }, [getIframeDoc]);

  const applySpanStyle = useCallback((styleProp, styleValue) => {
    const doc = getIframeDoc();
    if (!doc) return;

    // Use the range captured on mousedown (before dropdown stole focus)
    const range = pendingRangeRef.current;
    if (!range || range.collapsed) return;

    // Restore selection so DOM ops work on the right spot
    const sel = doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    try {
      const frag = range.extractContents();
      const span = doc.createElement('span');
      span.style[styleProp] = styleValue;
      span.appendChild(frag);
      range.insertNode(span);
      // Re-select the newly inserted span contents
      const newRange = doc.createRange();
      newRange.selectNodeContents(span);
      sel.removeAllRanges();
      sel.addRange(newRange);
      savedSelectionRef.current = newRange.cloneRange();
    } catch (err) {
      console.warn('applySpanStyle failed', err);
    }

    pendingRangeRef.current = null;
    iframeRef.current?.contentWindow?.focus();
  }, [getIframeDoc, iframeRef]);

  const handleFontSize = (e) => {
    const size = e.target.value;
    setFontSize(size);
    applySpanStyle('fontSize', size);
  };

  const handleFontFamily = (e) => {
    const family = e.target.value;
    setFontFamily(family);
    applySpanStyle('fontFamily', family);
  };

  const handleTextColor = (e) => {
    const color = e.target.value;
    setTextColor(color);
    applySpanStyle('color', color);
  };

  const handleBgColor = (e) => {
    const color = e.target.value;
    setBgColor(color);
    applySpanStyle('backgroundColor', color);
  };

  const handleLink = () => {
    saveSelection();
    setShowLinkInput(true);
    setLinkUrl('');
  };

  const applyLink = () => {
    if (linkUrl.trim()) {
      execCmd('createLink', linkUrl.trim());
    }
    setShowLinkInput(false);
  };

  const handleImage = () => {
    const url = window.prompt(t('dewisoPage.enterImageUrl'));
    if (url?.trim()) {
      execCmd('insertImage', url.trim());
    }
  };

  const handleUndo = () => {
    const doc = getIframeDoc();
    if (!doc) return;
    doc.execCommand('undo', false, null);
    iframeRef.current?.contentWindow?.focus();
  };

  const handleRedo = () => {
    const doc = getIframeDoc();
    if (!doc) return;
    doc.execCommand('redo', false, null);
    iframeRef.current?.contentWindow?.focus();
  };

  const btn = (active) =>
    `px-2 py-1 rounded text-sm font-medium border transition-all select-none cursor-pointer ${
      active
        ? 'bg-indigo-600 text-white border-indigo-600'
        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
    }`;

  return (
    <div
      className="flex flex-wrap items-center gap-1 p-2 border-b bg-slate-50 border-slate-200"
      // CRITICAL: prevent mousedown from stealing focus from the iframe
      onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
    >
      {/* Undo / Redo */}
      <button className={btn(false)} onClick={handleUndo} title={t('dewisoPage.undo')}>↩</button>
      <button className={btn(false)} onClick={handleRedo} title={t('dewisoPage.redo')}>↪</button>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Font family */}
      <select
        className="text-xs border border-slate-200 rounded px-1 py-1 bg-white text-slate-700 cursor-pointer"
        value={fontFamily}
        onChange={handleFontFamily}
        onMouseDown={(e) => { e.stopPropagation(); captureRangeForSelect(); }}
        title={t('dewisoPage.fontFamily')}
      >
        {FONT_FAMILIES.map((f) => (
          <option key={f} value={f} style={{ fontFamily: f }}>
            {f.split(',')[0]}
          </option>
        ))}
      </select>

      {/* Font size */}
      <select
        className="text-xs border border-slate-200 rounded px-1 py-1 bg-white text-slate-700 cursor-pointer w-20"
        value={fontSize}
        onChange={handleFontSize}
        onMouseDown={(e) => { e.stopPropagation(); captureRangeForSelect(); }}
        title={t('dewisoPage.fontSize')}
      >
        {FONT_SIZES.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Text color */}
      <label
        className="flex items-center gap-1 cursor-pointer px-1 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs select-none"
        title={t('dewisoPage.textColor') || 'Text color'}
        onMouseDown={(e) => { e.stopPropagation(); captureRangeForSelect(); }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M11 3L5.5 17h2.25l1.12-3h6.25l1.12 3h2.25L13 3h-2zm-1.38 9L12 5.67 14.38 12H9.62z"/><rect x="3" y="19" width="18" height="3" rx="1" fill={textColor}/></svg>
        <input
          type="color"
          className="w-0 h-0 opacity-0 absolute"
          value={textColor}
          onChange={handleTextColor}
        />
        <span style={{ width: 14, height: 4, background: textColor, borderRadius: 2, display: 'inline-block', border: '1px solid #ccc' }} />
      </label>

      {/* Background color */}
      <label
        className="flex items-center gap-1 cursor-pointer px-1 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs select-none"
        title={t('dewisoPage.bgColor') || 'Highlight color'}
        onMouseDown={(e) => { e.stopPropagation(); captureRangeForSelect(); }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M16.56 8.94L7.62 0 6.21 1.41l2.38 2.38-5.15 5.15a1.49 1.49 0 0 0 0 2.12l5.5 5.5c.29.29.68.44 1.06.44s.77-.15 1.06-.44l5.5-5.5c.59-.58.59-1.53 0-2.12zM5.21 10L10 5.21 14.79 10H5.21zM19 11.5s-2 2.17-2 3.5c0 1.1.9 2 2 2s2-.9 2-2c0-1.33-2-3.5-2-3.5z"/><rect x="3" y="19" width="18" height="3" rx="1" fill={bgColor}/></svg>
        <input
          type="color"
          className="w-0 h-0 opacity-0 absolute"
          value={bgColor}
          onChange={handleBgColor}
        />
        <span style={{ width: 14, height: 4, background: bgColor, borderRadius: 2, display: 'inline-block', border: '1px solid #ccc' }} />
      </label>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Bold / Italic / Underline / Strike */}
      <button className={btn(activeFormats.bold)} onClick={() => execCmd('bold')} title={t('dewisoPage.bold')}><b>B</b></button>
      <button className={btn(activeFormats.italic)} onClick={() => execCmd('italic')} title={t('dewisoPage.italic')}><i>I</i></button>
      <button className={btn(activeFormats.underline)} onClick={() => execCmd('underline')} title={t('dewisoPage.underline')}><u>U</u></button>
      <button className={btn(activeFormats.strikeThrough)} onClick={() => execCmd('strikeThrough')} title={t('dewisoPage.strikethrough')}><s>S</s></button>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Alignment */}
      <button className={btn(activeFormats.justifyLeft)} onClick={() => execCmd('justifyLeft')} title={t('dewisoPage.alignLeft')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M3 5h18v2H3V5zm0 4h12v2H3V9zm0 4h18v2H3v-2zm0 4h12v2H3v-2z"/></svg>
      </button>
      <button className={btn(activeFormats.justifyCenter)} onClick={() => execCmd('justifyCenter')} title={t('dewisoPage.alignCenter')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M3 5h18v2H3V5zm3 4h12v2H6V9zm-3 4h18v2H3v-2zm3 4h12v2H6v-2z"/></svg>
      </button>
      <button className={btn(activeFormats.justifyRight)} onClick={() => execCmd('justifyRight')} title={t('dewisoPage.alignRight')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M3 5h18v2H3V5zm6 4h12v2H9V9zm-6 4h18v2H3v-2zm6 4h12v2H9v-2z"/></svg>
      </button>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Lists */}
      <button className={btn(activeFormats.insertUnorderedList)} onClick={() => execCmd('insertUnorderedList')} title={t('dewisoPage.bulletList')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M4 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm3-1h14v2H7V5zm-3 7a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm3-1h14v2H7v-2zm-3 7a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm3-1h14v2H7v-2z"/></svg>
      </button>
      <button className={btn(activeFormats.insertOrderedList)} onClick={() => execCmd('insertOrderedList')} title={t('dewisoPage.numberedList')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M3 4h1v3H3V4zm4 1h14v2H7V5zM3 9h2v1H4v1h1v1H3V9zm4 2h14v2H7v-2zm-4 4h2v1H4l2 3H3l-1-1.5L4 15H3v-1zm4 1h14v2H7v-2z"/></svg>
      </button>

      <div className="w-px h-5 bg-slate-300 mx-1" />

      {/* Link */}
      <button className={btn(false)} onClick={handleLink} title={t('dewisoPage.insertLink')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>
      </button>

      {/* Image */}
      <button className={btn(false)} onClick={handleImage} title={t('dewisoPage.insertImage')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/></svg>
      </button>

      {/* Remove formatting */}
      <button className={btn(false)} onClick={() => execCmd('removeFormat')} title={t('dewisoPage.removeFormatting')}>
        <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M6 5v.18L8.82 8h2.4l-.72 1.68 2.1 2.1L14.21 8H20V5H6zm-2.81-1L1.27 1.27 0 2.54 4.73 7.27 3.55 10h2.41l1.27 3h2.41l-1-2.41L13.45 15l-1.24 3H15l.72-1.71L18.46 20l1.27-1.27L3.19 4z"/></svg>
      </button>

      {/* Inline link input */}
      {showLinkInput && (
        <div className="flex items-center gap-1 ml-1">
          <input
            autoFocus
            className="text-xs border border-slate-300 rounded px-2 py-1 w-48"
            placeholder="https://..."
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applyLink(); if (e.key === 'Escape') setShowLinkInput(false); }}
          />
          <button className="text-xs px-2 py-1 bg-indigo-600 text-white rounded" onClick={applyLink}>{t('dewisoPage.ok')}</button>
          <button className="text-xs px-2 py-1 bg-slate-200 rounded" onClick={() => setShowLinkInput(false)}>{t('dewisoPage.close')}</button>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   MAIN PAGE
───────────────────────────────────────────────────────────────────────────── */
export default function DewisoPage() {
  const { isDark } = useTheme();
  const { t } = useTranslation('common');

  // Layout & colours
  const [layout, setLayout] = useState('one_col');
  const [navBg, setNavBg] = useState('#2A0948');
  const [navText, setNavText] = useState('#ffffff');
  const [contentBg, setContentBg] = useState('#F5F5F5');
  const [contentText, setContentText] = useState('#000000');

  // Template meta
  const [templateName, setTemplateName] = useState('My Dewiso Template');
  const [bodyHtml, setBodyHtml] = useState(() => ONE_COL_BODY);
  // Only relevant for layout === 'own_html' — the <style>/<link> tags pulled
  // from an uploaded HTML file's own <head> (see extractHeadExtra), kept
  // separate from bodyHtml so it round-trips through history save/load
  // without duplicating itself into the saved document on every reload.
  const [ownHtmlHead, setOwnHtmlHead] = useState('');

  // History
  const [history, setHistory] = useState([]);
  const [selectedHistoryId, setSelectedHistoryId] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [saving, setSaving] = useState(false);

  // Template gallery tab: '1img' | '2img' | '3img'
  const [templateTab, setTemplateTab] = useState('1img');

  // Images
  const [uploadingImages, setUploadingImages] = useState(false);
  const [uploadedImages, setUploadedImages] = useState([]);

  // Admin-only: auto-build a listing from an Amazon link into the currently
  // selected template
  const [autoBuildOpen, setAutoBuildOpen] = useState(false);
  const [autoBuildUrl, setAutoBuildUrl] = useState('');
  const [autoBuildLoading, setAutoBuildLoading] = useState(false);
  const [autoBuildError, setAutoBuildError] = useState('');

  // Alert
  const [alert, setAlert] = useState(null);

  // Iframe ref (the live editable preview lives inside an iframe so it has
  // its own document — this is the key to keeping focus stable)
  const iframeRef = useRef(null);

  // Tracks whether iframe content is initialised
  const iframeReadyRef = useRef(false);

  // Suppress re-inject while user is actively editing
  const isEditingRef = useRef(false);

  /* ── Load history ── */
  useEffect(() => {
    const load = async () => {
      try {
        setLoadingHistory(true);
        const res = await dewisoAPI.getHistory(30);
        setHistory(res?.data?.items || []);
      } catch (err) {
        setAlert({ type: 'error', message: err.response?.data?.error || t('dewisoPage.failedToLoadHistory') });
      } finally {
        setLoadingHistory(false);
      }
    };
    load();
  }, []);

  /* ── Full HTML for download/copy ── */
  const fullHtml = useMemo(
    () => (layout === 'own_html'
      ? buildOwnHtmlFullHtml(bodyHtml, ownHtmlHead)
      : buildFullHtml(bodyHtml, { navBg, navText, contentBg, contentText })),
    [layout, bodyHtml, navBg, navText, contentBg, contentText, ownHtmlHead]
  );

  /* ── Write content into iframe ──
     We write the full themed page into the iframe but also set it
     contenteditable so the user can edit directly inside. */
  const writeIframe = useCallback((html) => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    doc.open();
    doc.write(html);
    doc.close();
    // Make body editable
    doc.body.contentEditable = 'true';
    doc.body.style.outline = 'none';
    doc.designMode = 'on'; // enables execCommand on the whole doc
    iframeReadyRef.current = true;

    // Listen for changes inside iframe
    const onInput = () => {
      isEditingRef.current = true;
      setBodyHtml(doc.body.innerHTML);
    };
    const onBlur = () => { isEditingRef.current = false; };
    const onFocus = () => { isEditingRef.current = true; };

    doc.body.addEventListener('input', onInput);
    doc.body.addEventListener('blur', onBlur, true);
    doc.body.addEventListener('focus', onFocus, true);

    // Image click → replace src
    doc.body.addEventListener('click', (e) => {
      const img = e.target?.closest?.('img');
      if (!img) return;
      const choice = window.confirm(t('dewisoPage.chooseImageAction'));
      if (!choice) return;
      const url = window.prompt(t('dewisoPage.imageUrl'));
      if (url?.trim()) {
        img.src = url.trim();
        setBodyHtml(doc.body.innerHTML);
      }
    });
  }, []);

  /* ── Initial iframe load ── */
  useEffect(() => {
    // Small delay to ensure iframe is mounted
    const t = setTimeout(() => {
      writeIframe(fullHtml);
    }, 100);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── Live-update CSS vars in iframe when colors change ──
     Instead of full writeIframe (which destroys edits), we just patch
     the :root CSS variables directly in the iframe's document. ── */
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    // Find or create our theme <style> tag
    let styleEl = doc.getElementById('__dewiso_theme__');
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = '__dewiso_theme__';
      doc.head?.appendChild(styleEl);
    }
    styleEl.textContent = `
      :root {
        --nav-bg: ${navBg} !important;
        --nav-text: ${navText} !important;
        --content-bg: ${contentBg} !important;
        --content-text: ${contentText} !important;
      }
      #title-part     { background: ${navBg} !important; color: ${navText} !important; }
      #copyright-part { background: ${navBg} !important; color: ${navText} !important; }
      .primary-text-color   { color: ${navText} !important; }
      .secondary-color-text { color: ${contentText} !important; }
      .secondary-color-bg   { background-color: ${contentBg} !important; }
      body { background: ${contentBg} !important; color: ${contentText} !important; }
    `;
  }, [navBg, navText, contentBg, contentText]);

  /* ── Handlers ── */
  const handleUploadHtmlFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const extracted = extractEditableHtml(text);
      const headExtra = extractHeadExtra(text);
      if (!extracted) {
        setAlert({ type: 'error', message: t('dewisoPage.loadFileFailed') });
        return;
      }
      setLayout('own_html');
      setOwnHtmlHead(headExtra);
      setBodyHtml(extracted);
      writeIframe(buildOwnHtmlFullHtml(extracted, headExtra));
      setAlert({ type: 'success', message: t('dewisoPage.loadedFile', { fileName: file.name }) });
    } catch (err) {
      setAlert({ type: 'error', message: t('dewisoPage.loadFileFailed') });
    } finally {
      // Without this, re-selecting the exact same file name a second time
      // (e.g. after fixing it and re-uploading) never fires onChange again.
      e.target.value = '';
    }
  };

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      setUploadingImages(true);
      const formData = new FormData();
      files.forEach((f) => formData.append('images', f));
      if (selectedHistoryId) formData.append('templateId', selectedHistoryId);
      const res = await dewisoAPI.uploadImages(formData);
      const items = Array.isArray(res?.data?.items) ? res.data.items : [];
      setUploadedImages((prev) => {
        const merged = [...prev, ...items];
        const seen = new Set();
        return merged.filter((img) => {
          const key = `${img?.localUrl}|${img?.ebayUrl}|${img?.fileName}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      });
      setAlert({ type: 'success', message: t('dewisoPage.uploadedImagesCount', { count: items.length }) });
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.error || t('dewisoPage.uploadFailed') });
    } finally {
      setUploadingImages(false);
      e.target.value = '';
    }
  };

  const saveTemplate = async () => {
    try {
      setSaving(true);
      const payload = {
        id: selectedHistoryId || undefined,
        name: templateName || 'Untitled',
        mode: layout,
        html: fullHtml,
        meta: { navBg, navText, contentBg, contentText, images: uploadedImages, ownHtmlHead },
      };
      const res = await dewisoAPI.saveHistory(payload);
      const nextId = res?.data?.id || selectedHistoryId;
      const list = await dewisoAPI.getHistory(30);
      setHistory(list?.data?.items || []);
      setSelectedHistoryId(nextId || null);
      setAlert({ type: 'success', message: t('dewisoPage.templateSaved') });
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.error || t('dewisoPage.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  const loadFromHistory = (item) => {
    setSelectedHistoryId(item.id);
    setTemplateName(item.name || 'Untitled');
    const mode = item.mode || 'one_col';
    setLayout(mode);
    const extracted = extractEditableHtml(item.html || '');
    setBodyHtml(extracted);
    const headExtra = mode === 'own_html' ? (item.meta?.ownHtmlHead || '') : '';
    setOwnHtmlHead(headExtra);
    if (item.meta) {
      setNavBg(item.meta.navBg || '#2A0948');
      setNavText(item.meta.navText || '#ffffff');
      setContentBg(item.meta.contentBg || '#F5F5F5');
      setContentText(item.meta.contentText || '#000000');
      setUploadedImages(Array.isArray(item.meta.images) ? item.meta.images : []);
    }
    if (mode === 'own_html') {
      writeIframe(buildOwnHtmlFullHtml(extracted, headExtra));
    } else {
      writeIframe(buildFullHtml(extracted, {
        navBg: item.meta?.navBg || navBg,
        navText: item.meta?.navText || navText,
        contentBg: item.meta?.contentBg || contentBg,
        contentText: item.meta?.contentText || contentText,
      }));
    }
  };

  const deleteHistoryItem = async (item) => {
    if (!window.confirm(t('dewisoPage.confirmDeleteHistory', { name: item.name }))) return;
    const previous = history;
    setHistory((prev) => prev.filter((h) => h.id !== item.id));
    if (selectedHistoryId === item.id) setSelectedHistoryId(null);
    try {
      await dewisoAPI.deleteHistory(item.id);
    } catch (err) {
      setHistory(previous);
      setAlert({ type: 'error', message: err.response?.data?.error || t('dewisoPage.deleteHistoryFailed') });
    }
  };

  const loadCheckilaTemplate = (tpl) => {
    setSelectedHistoryId(null);
    setTemplateName(tpl.name);
    setLayout('two_col');
    setOwnHtmlHead('');
    setNavBg(tpl.navBg);
    setNavText(tpl.navText);
    setContentBg(tpl.contentBg);
    setContentText(tpl.contentText);
    setBodyHtml(tpl.body);
    writeIframe(buildFullHtml(tpl.body, {
      navBg: tpl.navBg, navText: tpl.navText,
      contentBg: tpl.contentBg, contentText: tpl.contentText,
    }));
  };

  // How many image slots the CURRENTLY LOADED template actually has — derived
  // from the real HTML, not from which gallery tab happens to be highlighted.
  // A saved template's own image count has no relationship to the browse-tab
  // state (loadFromHistory/loadCheckilaTemplate never touch templateTab), so
  // using the tab here was asking the backend for the wrong number of images
  // and leaving the rest of the gallery stuck on the previous product's
  // photos. The backend uses this to know exactly how many Amazon images to
  // pull/re-host (see routes/dewiso.js's POST /auto-build).
  const loadedImageCount = useMemo(() => {
    try {
      const parsed = new DOMParser().parseFromString(bodyHtml || '', 'text/html');
      const count = parsed.querySelectorAll('#image-gallery img').length;
      return Math.min(3, Math.max(1, count || 1));
    } catch {
      return 1;
    }
  }, [bodyHtml]);

  const handleAutoBuild = async () => {
    const amazonUrl = autoBuildUrl.trim();
    if (!amazonUrl) return;

    setAutoBuildLoading(true);
    setAutoBuildError('');
    try {
      const res = await dewisoAPI.autoBuild({ amazonUrl, imageCount: loadedImageCount });
      const { title, description, images } = res?.data || {};

      const doc = iframeRef.current?.contentDocument;
      if (!doc) throw new Error('Editor is not ready yet');

      const titleEl = doc.querySelector('#title-part h1');
      if (titleEl && title) titleEl.textContent = title;

      // A hand-edited saved template's #description-part can contain
      // ANYTHING — multiple <p>s, <div>s (contentEditable's default
      // paragraph separator), <br>-separated bare text, bullet lists, or a
      // mix, depending entirely on how that description was typed/pasted
      // last time (even the built-in templates ship with more than one
      // paragraph plus a bullet list, not just one clean <p>). Trying to
      // find and update "the" existing paragraph kept leaving some of that
      // old structure's text behind. The only fully reliable fix: wipe
      // #description-part's contents entirely and rebuild it from scratch.
      // The backend returns one rewritten bullet per line (newline-
      // separated) when Amazon's "About this item" had its own bullets, so
      // each line becomes its own fresh paragraph — same bullet count and
      // structure as the real listing, just with rewritten text.
      const descriptionContainer = doc.querySelector('#description-part');
      if (descriptionContainer && description) {
        descriptionContainer.innerHTML = '';
        const lines = String(description).split('\n').map((line) => line.trim()).filter(Boolean);
        (lines.length ? lines : [String(description)]).forEach((line) => {
          const p = doc.createElement('p');
          p.textContent = line;
          descriptionContainer.appendChild(p);
        });
      }

      // Every gallery slot gets a fresh image — images.length now always
      // matches imageEls.length since we requested exactly loadedImageCount,
      // but the `if (!url) return` guard stays as a defensive fallback.
      const imageEls = doc.querySelectorAll('#image-gallery img');
      imageEls.forEach((img, index) => {
        const url = images?.[index];
        if (!url) return;
        img.src = url;
        if (title) img.alt = title;
      });

      // Keep the sidebar's uploaded-images list (persisted as meta.images on
      // save) in sync too, so re-saving this template afterward doesn't
      // silently keep pointing at the old product's photos.
      if (Array.isArray(images) && images.length) {
        setUploadedImages(images);
      }

      setBodyHtml(doc.body.innerHTML);
      setAutoBuildOpen(false);
      setAutoBuildUrl('');
      setAlert({ type: 'success', message: t('dewisoPage.autoBuildSuccess') });
    } catch (err) {
      setAutoBuildError(err?.response?.data?.error || err.message || t('dewisoPage.autoBuildFailed'));
    } finally {
      setAutoBuildLoading(false);
    }
  };

  const copyText = async (value) => {
    try {
      await navigator.clipboard.writeText(String(value || '').trim());
      setAlert({ type: 'success', message: t('dewisoPage.copied') });
    } catch {
      setAlert({ type: 'warning', message: t('dewisoPage.copyFailed') });
    }
  };

  const downloadHtml = () => {
    const filename = `${templateName || 'dewiso'}.html`;
    const link = document.createElement('a');
    link.href = `data:text/html;charset=utf-8,${encodeURIComponent(fullHtml)}`;
    link.download = filename;
    link.click();
  };

  /* ── UI ── */
  return (
    <div className="page-shell">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <h1 className={`page-title ${isDark ? 'text-slate-100' : ''}`}>{t('dewisoPage.title')}</h1>
          <TutorialVideoButton />
        </div>
        <button className="btn-primary" onClick={saveTemplate} disabled={saving}>
          {saving ? t('dewisoPage.saving') : t('dewisoPage.saveToHistory')}
        </button>
      </div>

      {alert && <Alert type={alert.type} message={alert.message} onClose={() => setAlert(null)} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 mt-4">
        {/* ── LEFT PANEL ── */}
        <div className={`xl:col-span-4 rounded-2xl border p-4 space-y-4 ${isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'}`}>

          {/* ── Checkila Templates ── */}
          <div>
            <p className={`text-xs font-bold uppercase tracking-widest mb-2 ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
              ✦ Checkila Templates
            </p>
            {/* Tab switcher: 1 / 2 / 3 images */}
            <div className={`flex rounded-lg overflow-hidden border mb-3 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
              {[
                { key: '1img', label: '1 Image' },
                { key: '2img', label: '2 Images' },
                { key: '3img', label: '3 Images' },
              ].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setTemplateTab(key)}
                  className="flex-1 text-xs font-semibold py-1.5 transition-all"
                  style={{
                    background: templateTab === key
                      ? (isDark ? '#10b981' : '#065f46')
                      : (isDark ? '#1e293b' : '#f8fafc'),
                    color: templateTab === key ? '#fff' : (isDark ? '#94a3b8' : '#64748b'),
                    borderRight: key !== '3img' ? `1px solid ${isDark ? '#334155' : '#e2e8f0'}` : 'none',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {(templateTab === '1img' ? CHECKILA_TEMPLATES : templateTab === '2img' ? TWO_IMAGE_TEMPLATES : THREE_IMAGE_TEMPLATES).map((tpl) => (
                <button
                  key={tpl.id}
                  onClick={() => loadCheckilaTemplate(tpl)}
                  className="w-full text-left rounded-xl overflow-hidden border transition-all hover:shadow-md hover:-translate-y-0.5 active:translate-y-0"
                  style={{ borderColor: tpl.navBg + '55' }}
                >
                  <div style={{ background: `linear-gradient(135deg, ${tpl.navBg}, ${tpl.navBg}cc)` }} className="px-3 py-2 flex items-center justify-between">
                    <span style={{ color: tpl.navText, fontWeight: 700, fontSize: 12, letterSpacing: '0.5px' }}>{tpl.name}</span>
                    <span style={{ background: tpl.navText + '22', color: tpl.navText, fontSize: 10, padding: '2px 8px', borderRadius: 20, fontWeight: 600 }}>Load →</span>
                  </div>
                  <div style={{ background: tpl.contentBg, padding: '6px 12px', display: 'flex', gap: 6 }}>
                    {[tpl.navBg, tpl.navText, tpl.contentBg, tpl.contentText].map((c, i) => (
                      <span key={i} style={{ width: 14, height: 14, background: c, borderRadius: '50%', border: '1px solid #0002', display: 'inline-block' }} />
                    ))}
                    <span style={{ fontSize: 10, color: tpl.contentText + 'aa', marginLeft: 4, alignSelf: 'center' }}>
                      {templateTab === '1img' ? '1 image · optimized' : templateTab === '2img' ? '2 images · dual proof' : '3 images · full showcase'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAutoBuildOpen(true)}
              className={`mt-3 w-full flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                isDark ? 'bg-indigo-950/50 text-indigo-300 border border-indigo-800 hover:bg-indigo-900/50' : 'bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100'
              }`}
            >
              <Sparkles size={14} />
              {t('dewisoPage.autoBuildButton')}
            </button>
          </div>

          <div className={`border-t ${isDark ? 'border-slate-700' : 'border-slate-200'}`} />

          {/* Layout selector */}
          <div>
            <p className={`text-sm font-semibold mb-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('dewisoPage.selectLayout')}</p>
            <div className="flex gap-2 flex-wrap">
              {['one_col', 'two_col', 'own_html'].map((l) => (
                <button
                  key={l}
                  className={`btn-secondary text-xs ${layout === l ? 'ring-2 ring-indigo-500' : ''}`}
                  onClick={() => {
                    setLayout(l);
                    // Load the correct default body when switching layouts
                    if (l === 'one_col') {
                      setOwnHtmlHead('');
                      setBodyHtml(ONE_COL_BODY);
                      writeIframe(buildFullHtml(ONE_COL_BODY, { navBg, navText, contentBg, contentText }));
                      setAlert({ type: 'success', message: t('dewisoPage.oneColumnTemplateLoaded') });
                    } else if (l === 'two_col') {
                      setOwnHtmlHead('');
                      setBodyHtml(TWO_COL_BODY);
                      writeIframe(buildFullHtml(TWO_COL_BODY, { navBg, navText, contentBg, contentText }));
                      setAlert({ type: 'success', message: t('dewisoPage.twoColumnsTemplateLoaded') });
                    }
                    // 'own_html' keeps whatever is currently in the editor
                  }}
                >
                  {l === 'one_col' ? t('dewisoPage.layoutOneColumn') : l === 'two_col' ? t('dewisoPage.layoutTwoColumns') : t('dewisoPage.layoutOwnHtml')}
                </button>
              ))}
            </div>
          </div>

          {/* Colors */}
          <div>
            <p className={`text-sm font-semibold mb-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              {t('dewisoPage.color')} <strong>{t('dewisoPage.navFooter')}</strong>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-500">
                {t('dewisoPage.background')}
                <div className="flex gap-2 mt-1">
                  <input type="color" value={navBg} onChange={(e) => setNavBg(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300" />
                  <input className="input-base text-xs flex-1" value={navBg} onChange={(e) => setNavBg(e.target.value)} />
                </div>
              </label>
              <label className="text-xs text-slate-500">
                {t('dewisoPage.text')}
                <div className="flex gap-2 mt-1">
                  <input type="color" value={navText} onChange={(e) => setNavText(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300" />
                  <input className="input-base text-xs flex-1" value={navText} onChange={(e) => setNavText(e.target.value)} />
                </div>
              </label>
            </div>
          </div>

          <div>
            <p className={`text-sm font-semibold mb-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              {t('dewisoPage.color')} <strong>{t('dewisoPage.contentArea')}</strong>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-500">
                {t('dewisoPage.background')}
                <div className="flex gap-2 mt-1">
                  <input type="color" value={contentBg} onChange={(e) => setContentBg(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300" />
                  <input className="input-base text-xs flex-1" value={contentBg} onChange={(e) => setContentBg(e.target.value)} />
                </div>
              </label>
              <label className="text-xs text-slate-500">
                {t('dewisoPage.text')}
                <div className="flex gap-2 mt-1">
                  <input type="color" value={contentText} onChange={(e) => setContentText(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-300" />
                  <input className="input-base text-xs flex-1" value={contentText} onChange={(e) => setContentText(e.target.value)} />
                </div>
              </label>
            </div>
          </div>

          {/* Template name + file upload */}
          <div className="space-y-2">
            <input
              className="input-base w-full"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder={t('dewisoPage.templateNamePlaceholder')}
            />
            <div className="flex flex-wrap gap-2">
              <label className="btn-secondary cursor-pointer text-xs">
                {t('dewisoPage.uploadHtml')}
                <input type="file" accept=".html,.htm" className="hidden" onChange={handleUploadHtmlFile} />
              </label>
              <label className={`btn-secondary cursor-pointer text-xs ${uploadingImages ? 'opacity-60' : ''}`}>
                {uploadingImages ? t('dewisoPage.uploading') : t('dewisoPage.uploadImages')}
                <input type="file" accept="image/*" multiple className="hidden" onChange={handleImageUpload} disabled={uploadingImages} />
              </label>
              <button
                className="btn-secondary text-xs"
                onClick={() => {
                  const nextLayout = layout === 'two_col' ? 'two_col' : 'one_col';
                  const body = nextLayout === 'two_col' ? TWO_COL_BODY : ONE_COL_BODY;
                  setLayout(nextLayout);
                  setOwnHtmlHead('');
                  setBodyHtml(body);
                  writeIframe(buildFullHtml(body, { navBg, navText, contentBg, contentText }));
                  setAlert({ type: 'success', message: t('dewisoPage.defaultTemplateLoaded') });
                }}
              >
                {t('dewisoPage.resetToDefault')}
              </button>
            </div>
          </div>

          {/* Uploaded images */}
          {uploadedImages.length > 0 && (
            <div>
              <p className={`text-sm font-semibold mb-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('dewisoPage.uploadedImages')}</p>
              <div className="space-y-2 max-h-48 overflow-auto">
                {uploadedImages.map((img, idx) => (
                  <div key={idx} className={`rounded-lg border p-2 flex gap-2 items-start ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
                    <img src={img?.ebayUrl || ''} alt="" className="h-10 w-10 rounded object-cover border border-slate-200" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold truncate">{img?.fileName || t('dewisoPage.imageLabel', { index: idx + 1 })}</p>
                      {img?.maxDimensionImageUrl && (
                        <button className="text-[11px] text-indigo-500 hover:underline" onClick={() => copyText(img.maxDimensionImageUrl)}>
                          {t('dewisoPage.copyEbayLink')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* History */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('dewisoPage.history')}</p>
              <button
                onClick={saveTemplate}
                disabled={saving}
                className="text-xs px-3 py-1.5 rounded-lg font-semibold transition-all"
                style={{ background: saving ? '#94a3b8' : '#4f46e5', color: '#fff', opacity: saving ? 0.7 : 1 }}
              >
                {saving ? '⏳ Saving…' : '💾 Save Now'}
              </button>
            </div>
            <div className="max-h-52 overflow-auto space-y-2">
              {loadingHistory ? (
                <p className="text-sm text-slate-500">{t('dewisoPage.loading')}</p>
              ) : history.length === 0 ? (
                <div className={`rounded-xl border-2 border-dashed p-4 text-center ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                  <div className="text-2xl mb-1">📂</div>
                  <p className="text-xs text-slate-500">No saved templates yet.<br/>Hit <strong>Save Now</strong> to keep your work.</p>
                </div>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className={`w-full rounded-lg border px-3 py-2 text-sm transition-all hover:shadow-sm flex items-start gap-2 ${
                      selectedHistoryId === item.id
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : isDark
                          ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <button type="button" onClick={() => loadFromHistory(item)} className="flex-1 min-w-0 text-left">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold truncate">{item.name}</div>
                        {selectedHistoryId === item.id && <span className="text-indigo-500 text-xs flex-shrink-0">● Active</span>}
                      </div>
                      <div className="text-xs opacity-60 mt-0.5">{item.updatedAt ? new Date(item.updatedAt).toLocaleString() : ''}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteHistoryItem(item)}
                      title={t('dewisoPage.deleteHistoryItem')}
                      className={`flex-shrink-0 p-1 rounded transition ${isDark ? 'text-slate-500 hover:text-red-400 hover:bg-red-950/40' : 'text-slate-400 hover:text-red-600 hover:bg-red-50'}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL: Preview with embedded toolbar ── */}
        <div className={`xl:col-span-8 rounded-2xl border overflow-hidden flex flex-col ${isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'}`}>
          {/* Preview header */}
          <div className={`px-4 py-2 border-b text-sm flex justify-between items-center ${isDark ? 'border-slate-700 text-slate-200' : 'border-slate-200 text-slate-700'}`}>
            <span className="font-medium">{t('dewisoPage.livePreviewHint')}</span>
            <div className="flex gap-2">
              <button className="text-xs btn-secondary px-2 py-1" onClick={() => copyText(fullHtml)}>{t('dewisoPage.copyHtml')}</button>
              <button className="text-xs btn-secondary px-2 py-1" onClick={downloadHtml}>{t('dewisoPage.downloadHtml')}</button>
            </div>
          </div>

          {/* ★ Floating toolbar that edits the iframe — no focus loss ★ */}
          <FloatingToolbar iframeRef={iframeRef} />

          {/* Iframe — the preview lives here, fully editable */}
          <iframe
            ref={iframeRef}
            title="Dewiso Preview"
            className="flex-1 w-full border-0"
            style={{ minHeight: '600px' }}
            sandbox="allow-same-origin allow-scripts"
            onLoad={() => {
              // Re-enable designMode on any navigation inside iframe
              const doc = iframeRef.current?.contentDocument;
              if (doc && doc.body) {
                doc.body.contentEditable = 'true';
                doc.designMode = 'on';
              }
            }}
          />
        </div>
      </div>

      {autoBuildOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className={`w-full max-w-md rounded-2xl border p-5 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
            <div className="flex items-center justify-between mb-3">
              <h2 className={`text-sm font-semibold flex items-center gap-1.5 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                <Sparkles size={15} className="text-indigo-500" />
                {t('dewisoPage.autoBuildTitle')}
              </h2>
              <button
                type="button"
                onClick={() => { setAutoBuildOpen(false); setAutoBuildError(''); }}
                className={isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-400 hover:text-slate-700'}
              >
                <X size={16} />
              </button>
            </div>

            <p className={`text-xs mb-3 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {t('dewisoPage.autoBuildHint', { count: loadedImageCount })}
            </p>

            <input
              type="text"
              value={autoBuildUrl}
              onChange={(e) => setAutoBuildUrl(e.target.value)}
              placeholder="https://www.amazon.com/dp/..."
              disabled={autoBuildLoading}
              className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/40 ${
                isDark ? 'bg-slate-800 border-slate-600 text-slate-100 placeholder:text-slate-500' : 'bg-white border-slate-300 text-slate-900'
              }`}
            />

            {autoBuildError && <p className="text-xs text-red-500 mt-2">{autoBuildError}</p>}

            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => { setAutoBuildOpen(false); setAutoBuildError(''); }}
                disabled={autoBuildLoading}
              >
                {t('dewisoPage.cancel')}
              </button>
              <button
                type="button"
                className="btn-primary text-xs flex items-center gap-1.5"
                onClick={handleAutoBuild}
                disabled={autoBuildLoading || !autoBuildUrl.trim()}
              >
                {autoBuildLoading && <Loader2 size={13} className="animate-spin" />}
                {autoBuildLoading ? t('dewisoPage.autoBuildWorking') : t('dewisoPage.autoBuildSubmit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
