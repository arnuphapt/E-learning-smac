"use client";

import { useSession } from "next-auth/react";
import { LockIcon } from "lucide-react";
import { PageContainer } from "@/components/common/page-container";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, LoadingState } from "@/components/common/states";
import { PetCatalogView } from "@/components/master/pets/pet-catalog";
import { hasPermission, PERMISSIONS } from "@/lib/rbac";

const HEADER = {
  kicker: "ระบบหลังบ้าน · ข้อมูลหลัก (Master Data)",
  title: "สารบัญสัตว์",
};

export default function MasterPetsPage() {
  const { data: session, status } = useSession();

  if (status === "loading") {
    return (
      <PageContainer>
        <LoadingState />
      </PageContainer>
    );
  }

  if (!hasPermission(session?.user, PERMISSIONS.MASTER_MANAGE)) {
    return (
      <PageContainer>
        <PageHeader {...HEADER} />
        <EmptyState icon={<LockIcon />} title="ไม่มีสิทธิ์เข้าถึงหน้านี้" />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader {...HEADER} description="รายชื่อสัตว์ทุกสายพันธุ์ในระบบฟักไข่ พร้อมจำนวนนักศึกษาที่ฟักได้" />
      <PetCatalogView />
    </PageContainer>
  );
}
