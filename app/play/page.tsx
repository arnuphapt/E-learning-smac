import type { Metadata } from "next";
import Link from "next/link";
import { PageContainer } from "@/components/common/page-container";
import { JoinPinForm } from "@/components/student/live/join-pin-form";

export const metadata: Metadata = { title: "เล่นควิซด้วย PIN" };

// Public page: people without an account join a live quiz with its PIN. /play?pin=123456 prefills the PIN.
export default async function GuestJoinPage({ searchParams }: { searchParams: Promise<{ pin?: string | string[] }> }) {
  const { pin } = await searchParams;
  return (
    <PageContainer className="mx-auto max-w-lg">
      <JoinPinForm
        endpoint="/api/play/join"
        roomBase="/play"
        initialPin={typeof pin === "string" && /^\d{6}$/.test(pin) ? pin : ""}
      />
      <p className="text-center text-sm text-muted-foreground">
        เป็นนักศึกษาของวิทยาลัย?{" "}
        <Link href="/s/live" className="font-semibold text-primary underline underline-offset-4">
          เข้าสู่ระบบเพื่อเก็บแต้ม
        </Link>
      </p>
    </PageContainer>
  );
}
