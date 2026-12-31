import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { message } from 'antd';
import Vditor from 'vditor';
import { uploadAsset } from '../../api/client';
import { fileToBase64 } from '../../utils/markdown';

export interface VditorEditorHandle {
  getValue: () => string;
  setValue: (val: string) => void;
}

interface VditorEditorProps {
  docPath: string;
  initialValue: string;
  isDark: boolean;
  onChange?: (val: string) => void;
  onSaveShortcut?: (val: string) => void;
}

export const VditorEditor = React.forwardRef<VditorEditorHandle, VditorEditorProps>(
  ({ docPath, initialValue, isDark, onChange, onSaveShortcut }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const vditorRef = useRef<Vditor | null>(null);
    const readyRef = useRef<boolean>(false);
    const latestValueRef = useRef<string>(initialValue);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSaveShortcut);
    const docPathRef = useRef(docPath);

    onChangeRef.current = onChange;
    onSaveRef.current = onSaveShortcut;
    docPathRef.current = docPath;

    useImperativeHandle(ref, () => ({
      getValue: () => {
        if (vditorRef.current && readyRef.current) {
          return vditorRef.current.getValue();
        }
        return latestValueRef.current;
      },
      setValue: (val: string) => {
        latestValueRef.current = val;
        if (vditorRef.current && readyRef.current) {
          vditorRef.current.setValue(val);
        }
      },
    }));

    // Mount Vditor once per docPath
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      readyRef.current = false;
      latestValueRef.current = initialValue;

      const instance = new Vditor(container, {
        cdn: '/vendor/vditor',
        mode: 'ir',
        theme: isDark ? 'dark' : 'classic',
        value: initialValue,
        height: '100%',
        minHeight: 460,
        cache: { enable: false },
        outline: { enable: false, position: 'right' },
        counter: { enable: true, type: 'text' },
        toolbarConfig: { pin: true },
        toolbar: [
          'headings',
          'bold',
          'italic',
          'strike',
          '|',
          'list',
          'ordered-list',
          'check',
          'quote',
          'line',
          '|',
          'code',
          'inline-code',
          'table',
          'link',
          'upload',
          '|',
          'undo',
          'redo',
          '|',
          'edit-mode',
          'preview',
          'fullscreen',
        ],
        preview: {
          theme: {
            current: isDark ? 'dark' : 'light',
            path: '/vendor/vditor/dist/css/content-theme',
          },
          hljs: {
            style: isDark ? 'github-dark' : 'github',
          },
          math: {
            engine: 'KaTeX',
            inlineDigit: true,
          },
        },
        upload: {
          accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml',
          multiple: true,
          handler: (files: File[]) => {
            void (async () => {
              for (const file of files) {
                try {
                  const base64 = await fileToBase64(file);
                  const res = await uploadAsset({
                    docPath: docPathRef.current,
                    filename: file.name || 'paste.png',
                    contentBase64: base64,
                  });
                  const safeAlt = (file.name || 'image').replace(/\.[^.]+$/, '');
                  instance.insertValue(`![${safeAlt}](/kb-asset/${res.assetPath})\n`);
                  message.success(`图片已上传：${res.assetPath}`);
                } catch (err) {
                  message.error(err instanceof Error ? err.message : '图片上传失败');
                }
              }
            })();
            return null;
          },
        },
        input: (val: string) => {
          latestValueRef.current = val;
          onChangeRef.current?.(val);
        },
        after: () => {
          readyRef.current = true;
          instance.setValue(latestValueRef.current);
        },
      });

      vditorRef.current = instance;

      return () => {
        readyRef.current = false;
        try {
          instance.destroy();
        } catch {
          // ignore destroy race
        }
        vditorRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docPath]);

    // Sync light/dark theme dynamically
    useEffect(() => {
      if (vditorRef.current && readyRef.current) {
        try {
          vditorRef.current.setTheme(
            isDark ? 'dark' : 'classic',
            isDark ? 'dark' : 'light',
            isDark ? 'github-dark' : 'github'
          );
        } catch {
          // ignore
        }
      }
    }, [isDark]);

    // Ctrl+S / Cmd+S shortcut
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          const current =
            vditorRef.current && readyRef.current
              ? vditorRef.current.getValue()
              : latestValueRef.current;
          onSaveRef.current?.(current);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    return (
      <div className="kb-vditor-host">
        <div ref={containerRef} className="kb-vditor-mount" />
      </div>
    );
  }
);

VditorEditor.displayName = 'VditorEditor';
