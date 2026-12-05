import {useStatus,useRequest} from '@/ui/hooks';
import {Card,Notice} from '@/ui/components';
export default function SidebarSetting(){
 const {data:status}=useStatus(),update=useRequest('prefs.update');
 return <Card><label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={status?.prefs.showSidebar??false} disabled={update.isPending} onChange={e=>update.mutate({showSidebar:e.target.checked})}/>Show Wika in sidebar</label><p className="mt-2 text-xs text-muted">Open the sidebar when you click the Wika icon. Uncheck to use the normal popup.</p>{update.error&&<Notice tone="danger">{update.error.message}</Notice>}</Card>;
}
