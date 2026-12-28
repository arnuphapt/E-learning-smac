import { GuestRoom } from "@/components/student/live/guest-room";

export default async function GuestRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GuestRoom id={id} />;
}
