import { SectionHeading } from '@/components/layout/SectionHeading'

import { AdminLayout } from './AdminLayout'

export function RegistryAdminPage() {
  return (
    <AdminLayout nav>
      <SectionHeading
        level={1}
        className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Registry
      </SectionHeading>
    </AdminLayout>
  )
}
