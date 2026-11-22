import { defineCollection } from "@cmsmu/core";

export const campaignsCollection = defineCollection({
  name: "campaigns",
  label: "Program Kampanye",
  description: "Daftar program penggalangan dana & sosial.",
  icon: "fas fa-bullhorn",
  menuGroup: "Content",
  pluginId: "collections-demo",
  workflow: true,
  fields: {
    title: {
      type: "text",
      label: "Nama Program",
      required: true,
      max: 150,
    },
    target_amount: {
      type: "integer",
      label: "Target Dana (Rp)",
      required: true,
      min: 10000,
    },
    description: {
      type: "richtext",
      label: "Deskripsi Program",
      required: false,
    },
    banner: {
      type: "media",
      label: "Banner Program",
      required: false,
    },
    status: {
      type: "select",
      label: "Status Program",
      options: ["draft", "published", "archived"],
      default: "draft",
    },
  },
  indexes: [["status", "created_at"]],
  listFields: ["title", "target_amount", "status"],
  access: {
    read: ["superadmin", "admin", "editor"],
    write: ["superadmin", "admin", "editor"],
  },
});

export const donationsCollection = defineCollection({
  name: "donations",
  label: "Donasi Masuk",
  description: "Catatan transaksi donasi masuk yang terhubung ke Program Kampanye.",
  icon: "fas fa-hand-holding-heart",
  menuGroup: "Content",
  pluginId: "collections-demo",
  fields: {
    donor_name: {
      type: "text",
      label: "Nama Donatur",
      required: true,
      max: 120,
    },
    amount: {
      type: "integer",
      label: "Nominal Donasi (Rp)",
      required: true,
      min: 1000,
    },
    campaign_id: {
      type: "relation",
      label: "Program Kampanye",
      to: "col_campaigns",
      required: false,
    },
    proof: {
      type: "media",
      label: "Bukti Transfer",
      required: false,
    },
    status: {
      type: "select",
      label: "Status Verifikasi",
      options: ["pending", "verified", "rejected"],
      default: "pending",
    },
  },
  indexes: [
    ["status", "created_at"],
    ["campaign_id", "status"],
  ],
  listFields: ["donor_name", "amount", "campaign_id", "status"],
  access: {
    read: ["superadmin", "admin", "editor"],
    write: ["superadmin", "admin"],
  },
});
