import { PageContainer } from "@/components/common/page-container";
import { PetCollection } from "@/components/pets/pet-collection";

export default function StudentPetsCollectionPage() {
  return (
    <PageContainer className="max-w-lg pt-3 pb-6 md:pt-5 md:pb-8">
      <PetCollection />
    </PageContainer>
  );
}
