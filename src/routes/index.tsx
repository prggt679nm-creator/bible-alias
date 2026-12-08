import { createFileRoute } from "@tanstack/react-router";
import { AliasGame } from "@/components/alias-game";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <AliasGame />;
}
