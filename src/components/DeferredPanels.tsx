import React, { lazy, Suspense } from 'react';
import { useI18n } from '../i18n';

type PanelProps = { name: string; onClose: () => void; modal?: boolean };

function Notice({ name, onClose, modal, failed }: PanelProps & { failed?: boolean }) {
  const { tr } = useI18n();
  const closeRef = React.useRef<HTMLButtonElement>(null);
  React.useLayoutEffect(() => {
    if (!modal) return;
    const previous = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [modal]);
  const body = (
    <>
      <p role={failed ? 'alert' : 'status'}>
        {failed ? tr(`${name}未能打开。请保存工作后刷新页面再试。`, `Could not open ${name}. Save your work and reload to retry.`)
          : tr(`正在加载${name}…`, `Loading ${name}…`)}
      </p>
      <button ref={closeRef} type="button" className="btn btn-sm" onClick={onClose}>{tr('关闭', 'Close')}</button>
    </>
  );
  return modal ? (
    <div className="modal-backdrop">
      <section className="modal" role="dialog" aria-modal="true" aria-label={name}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
          if (event.key === 'Tab') { event.preventDefault(); closeRef.current?.focus(); }
        }}>
        <div className="modal-body">{body}</div>
      </section>
    </div>
  ) : <section className="modal-body" aria-label={name}>{body}</section>;
}

// A stale/missing optional chunk must not take the chat and unsent draft down with it.
class PanelBoundary extends React.Component<React.PropsWithChildren<PanelProps>, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const { children, ...notice } = this.props;
    if (this.state.failed) return <Notice {...notice} failed />;
    return <Suspense fallback={<Notice {...notice} />}>{children}</Suspense>;
  }
}

// Create each lazy type once, not during render (which would reset the panel's state).
function withPanel<P extends { onClose: () => void }>(
  View: React.ComponentType<P>, zh: string, en: string, modal = true,
): React.FC<P> {
  return function DeferredPanel(props) {
    const { tr } = useI18n();
    return <PanelBoundary name={tr(zh, en)} onClose={props.onClose} modal={modal}><View {...props} /></PanelBoundary>;
  };
}

export const WorkflowTemplateCanvas = withPanel(
  lazy(() => import('./WorkflowTemplateCanvas').then(m => ({ default: m.WorkflowTemplateCanvas }))),
  '工作流画布', 'workflow canvas', false,
);

export const WorkbenchModal = withPanel(
  lazy(() => import('./WorkbenchModal').then(m => ({ default: m.WorkbenchModal }))),
  '工作台', 'workbench',
);

export const GuideModal = withPanel(
  lazy(() => import('./GuideModal').then(m => ({ default: m.GuideModal }))),
  '使用指南', 'user guide',
);

export const InviteAgentModal = withPanel(
  lazy(() => import('./InviteAgentModal').then(m => ({ default: m.InviteAgentModal }))),
  '邀请成员', 'member invitation',
);

export const MemberProfileModal = withPanel(
  lazy(() => import('./MemberProfileModal').then(m => ({ default: m.MemberProfileModal }))),
  '成员资料', 'member profile',
);

export const ProvidersModal = withPanel(
  lazy(() => import('./ProvidersModal').then(m => ({ default: m.ProvidersModal }))),
  '模型配置', 'provider settings',
);
