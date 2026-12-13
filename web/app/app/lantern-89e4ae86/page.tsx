"use client";

import { Suspense } from "react";
import { AdminApp } from "@/components/app/admin/AdminApp";

export default function AdminPage() {
  return (
    <Suspense>
      <AdminApp />
    </Suspense>
  );
}
