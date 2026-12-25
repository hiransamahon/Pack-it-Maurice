import { useStore } from '../store'
import { viewerApi } from '../three/camera'

/** Buttons and hints on top of the 3D view. */
export function ViewerOverlay({ foldable, hint, onSnapshot }: { foldable: boolean; hint: string | null; onSnapshot: () => void }) {
  const fold = useStore((s) => s.fold)
  const playing = useStore((s) => s.playing)
  const set = useStore((s) => s.set)
  return (
    <>
      <div className="viewer-tools">
        <button className="btn small" onClick={() => viewerApi.resetView?.()} title="Put the camera back">
          Reset view
        </button>
        <button className="btn small primary" onClick={onSnapshot} title="Save a high-resolution PNG of this view">
          Save image
        </button>
      </div>
      {foldable && (
        <div className="fold-bar">
          <button className="btn small" onClick={() => set({ fold: fold >= 0.999 ? 0 : fold, playing: !playing })}>
            {playing ? 'Pause' : 'Play fold'}
          </button>
          <span className="small muted">Flat</span>
          <input type="range" min={0} max={1} step={0.001} value={fold} onChange={(e) => set({ fold: Number(e.target.value), playing: false })} />
          <span className="small muted">Folded</span>
        </div>
      )}
      {hint && <div className="viewer-hint small">{hint}</div>}
    </>
  )
}
