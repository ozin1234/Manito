import { redirect } from "next/navigation";

// 메인 화면은 public/k-road.html(사이트 디자인 + 같은 /api 연결). 이전 React 화면은 /classic에 남겨 둠.
export default function Home() {
  redirect("/k-road.html");
}
