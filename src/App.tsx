import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import './App.css'

type ProcessStatus = 'pending' | 'processing' | 'done' | 'error';

interface ItemState {
  id: string;
  file: File;
  name: string;
  status: ProcessStatus;
  errorMsg?: string;
}

interface PreviewItem {
  id: string;
  name: string;
  src: string;
}

function App() {
  const [items, setItems] = useState<ItemState[]>([]);
  const [maxSizeMB, setMaxSizeMB] = useState(5); // 預設2MB
  const [previews, setPreviews] = useState<PreviewItem[]>([]);
  const itemsRef = useRef<ItemState[]>(items);
  const processingRef = useRef(false);
  const clearedThisDragRef = useRef(false);

  // 將縮圖更新封裝，未來可改為在 API 檢查成功後呼叫
  const upsertPreview = useCallback((name: string, src: string) => {
    setPreviews(prev => {
      const existedIdx = prev.findIndex(p => p.name === name);
      const next: PreviewItem[] = [...prev];
      const newItem: PreviewItem = { id: crypto.randomUUID(), name, src };
      if (existedIdx >= 0) next[existedIdx] = newItem; else next.push(newItem);
      return next;
    });
  }, []);

  // keep ref in sync to avoid stale closures
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const totalCount = items.length;
  const processedCount = useMemo(() => items.filter(i => i.status === 'done' || i.status === 'error').length, [items]);
  const progressPercent = totalCount === 0 ? 0 : Math.round((processedCount / totalCount) * 100);
  const remainingSlots = useMemo(() => Math.max(0, 100 - previews.length), [previews.length]);

  const compressImage = useCallback(async (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取檔案失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxWidth = 350;
            const scale = Math.min(1, maxWidth / img.width);
            const targetWidth = Math.max(1, Math.round(img.width * scale));
            const targetHeight = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas 不支援'));
              return;
            }
            ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            resolve(dataUrl);
          } catch (err) {
            reject(new Error('壓縮失敗'));
          }
        };
        img.onerror = () => reject(new Error('影像載入失敗'));
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }, []);

  const processNext = useCallback(async () => {
    console.log('processNext', processingRef.current);
    if (processingRef.current) return;
    const currentItems = itemsRef.current;
    const nextIndex = currentItems.findIndex(i => i.status === 'pending');
    if (nextIndex === -1) return;
    processingRef.current = true;
    const current = currentItems[nextIndex];
    setItems(prev => prev.map((it, idx) => idx === nextIndex ? { ...it, status: 'processing' } : it));
    try {
      const dataUrl = await compressImage(current.file);
      // 更新處理結果
      setItems(prev => prev.map((it, idx) => idx === nextIndex ? { ...it, status: 'done' } : it));
      // 更新獨立縮圖清單：同檔名則覆蓋（未來改為 API 檢查成功後呼叫）
      upsertPreview(current.name, dataUrl);
    } catch (err: any) {
      setItems(prev => prev.map((it, idx) => idx === nextIndex ? { ...it, status: 'error', errorMsg: err?.message || '未知錯誤' } : it));
    } finally {
      processingRef.current = false;
    }
  }, [compressImage]);

  const onDrop = useCallback((acceptedFiles: File[], fileRejections: any[]) => {
    // 若 react-dropzone 因 maxFiles 直接拒絕（acceptedFiles 可能為空），改為提示並中止
    const hasTooManyRejection = Array.isArray(fileRejections) && fileRejections.some((rej: any) =>
      Array.isArray(rej?.errors) && rej.errors.some((e: any) => e?.code === 'too-many-files')
    );
    if (hasTooManyRejection) {
      alert('Too many files');
      return;
    }

    // 依目前總數限制本次可接受的數量（包含已存在的 items）
    const remaining = Math.max(0, 100 - itemsRef.current.length);
    if (acceptedFiles.length > remaining) {
      alert('Too many files');
      return;
    }
    const prepared: ItemState[] = [];
    acceptedFiles.forEach(file => {
      const isJpg = file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name);
      if (!isJpg) {
        prepared.push({ id: crypto.randomUUID(), file, name: file.name, status: 'error', errorMsg: '僅支援 JPG' });
        return;
      }
      // 2MB 限制，超過則標示錯誤
      const MAX_BYTES = maxSizeMB * 1024 * 1024;
      if (file.size > MAX_BYTES) {
        prepared.push({ id: crypto.randomUUID(), file, name: file.name, status: 'error', errorMsg: '[檔案過大]' });
        return;
      }
      prepared.push({ id: crypto.randomUUID(), file, name: file.name, status: 'pending' });
    });
    fileRejections.forEach((rej: any) => {
      const errors = Array.isArray(rej.errors) ? rej.errors : [];
      const invalidType = errors.some((e: any) => e.code === 'file-invalid-type');
      const tooLarge = errors.some((e: any) => e.code === 'file-too-large');
      const msg = invalidType
        ? '僅支援 JPG'
        : tooLarge
          ? '[檔案過大]'
          : (errors.map((e: any) => e.message).join(', ') || '檔案被拒絕');
      prepared.push({ id: crypto.randomUUID(), file: rej.file, name: rej.file.name, status: 'error', errorMsg: msg });
    });
    setItems(prev => {
      // 覆蓋同名檔案：同名則以新檔案取代舊項目
      const next = [...prev];
      const nameToIndex = new Map<string, number>();
      next.forEach((it, idx) => nameToIndex.set(it.name, idx));

      prepared.forEach(newItem => {
        const existedIdx = nameToIndex.get(newItem.name);
        if (existedIdx !== undefined) {
          next[existedIdx] = newItem;
        } else {
          nameToIndex.set(newItem.name, next.length);
          next.push(newItem);
        }
      });

      // 限制最多 100 筆，保留較新的在尾端
      if (next.length > 100) {
        return next.slice(next.length - 100);
      }
      return next;
    });
  }, [maxSizeMB]);

  // trigger processing on state changes
  useEffect(() => {
    if (!processingRef.current && items.some(i => i.status === 'pending')) {
      void processNext();
    }
  }, [items, processNext]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/jpeg': ['.jpg', '.jpeg'] },
    maxFiles: remainingSlots,
    maxSize: maxSizeMB * 1024 * 1024, // 動態最大檔案大小
    onDrop,
    multiple: true,
    onDragEnter: () => {
      if (!clearedThisDragRef.current) {
        processingRef.current = false;
        setItems([]);
        clearedThisDragRef.current = true;
      }
    },
    onDragLeave: () => {
      clearedThisDragRef.current = false;
    },
    onFileDialogOpen: () => {
      processingRef.current = false;
      setItems([]);
    },
    getFilesFromEvent: async (event: any) => {
      // 過濾資料夾，僅接受檔案
      const files: File[] = [];
      let hasDirectory = false;
      const dt = event?.dataTransfer;
      if (dt && dt.items && typeof dt.items[0]?.webkitGetAsEntry === 'function') {
        for (let i = 0; i < dt.items.length; i++) {
          const item = dt.items[i];
          const entry = item.webkitGetAsEntry?.();
          if (entry && entry.isDirectory) {
            hasDirectory = true;
            continue;
          }
          const f = item.getAsFile?.();
          if (f) files.push(f);
        }
      } else if ((event?.target as HTMLInputElement)?.files) {
        const list = (event.target as HTMLInputElement).files as FileList;
        for (let i = 0; i < list.length; i++) files.push(list[i]);
      }
      if (hasDirectory) {
        console.log('忽略資料夾：拖入的項目包含資料夾，僅處理檔案');
      }
      return files;
    },
  });

  // 刪除縮圖（不影響 items）
  const handleDeletePreview = (id: string) => {
    setPreviews(prev => prev.filter(p => p.id !== id));
  };

  return (
    <div className="app-root">
      <div className="pane left-pane">
        <div className="pane-header">縮圖預覽</div>
        <div className="thumbs">
          {previews.map(p => (
            <div className="thumb" key={p.id}>
              <img src={p.src} alt={p.name} />
              <div className="thumb-caption" title={p.name}>{p.name}</div>
              <button onClick={() => handleDeletePreview(p.id)} className="delete-button">×</button>
            </div>
          ))}
        </div>
      </div>
      <div className="pane right-pane">
        <div className="pane-header">拖拉上傳 JPG（最多100張）</div>
        <label className="max-size-label">
          最大檔案大小（MB）：
          <input type="number" min={1} max={20} value={maxSizeMB} onChange={e => setMaxSizeMB(Number(e.target.value))} />
        </label>
        <div className={`dropzone ${isDragActive ? 'active' : ''}`} {...getRootProps()}>
          <input {...getInputProps()} />
          {isDragActive ? '放開以上傳' : '拖拉或點擊選取 JPG 檔案'}
        </div>

        <div className="progress-wrap">
          <div className="progress-label">{processedCount}/{totalCount}</div>
          <div className="progress-bar">
            <div className="progress-bar-fill" style={{ width: `${progressPercent}%` }} />
          </div>
        </div>

        <ul className="file-list">
          {items.map(item => (
            <li key={item.id} className={`file-item ${item.status}`}>
              <span className="file-name" title={item.name}>{item.name}</span>
              {item.status === 'processing' && <span className="file-status">處理中…</span>}
              {item.status === 'done' && <span className="file-status ok">完成</span>}
              {item.status === 'error' && <span className="file-status err">錯誤：{item.errorMsg}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export default App
