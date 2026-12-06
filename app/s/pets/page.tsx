import { PageContainer } from "@/components/common/page-container";
import { PetHome } from "@/components/pets/pet-home";

export default function StudentPetsPage() {
  return (
    <PageContainer className="max-w-lg pt-3 pb-6 md:pt-5 md:pb-8">
      <PetHome />
    </PageContainer>
  );
}
