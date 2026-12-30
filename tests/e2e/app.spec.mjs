import { expect, test } from "@playwright/test";

test("local preview loads the CRM and primary navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Сегодня" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Заказы" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Клиенты" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Финансы" }).first()).toBeVisible();
});

test("orders and journal open from the main navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Заказы" }).first().click();
  await expect(page.getByRole("heading", { name: "Заказы" })).toBeVisible();

  await page.getByRole("button", { name: "Ещё" }).click();
  await page.getByRole("button", { name: "Журнал" }).click();
  await expect(page.getByRole("heading", { name: "Журнал" })).toBeVisible();
  await expect(page.getByLabel("Период журнала")).toHaveValue("");
});

test("internal monitoring HUD opens from the more menu", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Ещё" }).click();
  await page.getByRole("button", { name: "Мониторинг" }).click();
  await expect(page.getByRole("heading", { name: "Мониторинг системы" })).toBeVisible();
  await expect(page.getByText("Событий за 24 часа")).toBeVisible();
});

test("reminder scenario queue switches between before, winback and custom", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Ещё" }).click();
  await page.getByRole("button", { name: "Напоминания" }).click();
  await expect(page.getByRole("heading", { name: "Кому писать и когда" })).toBeVisible();
  await page.getByRole("button", { name: "Вернуть клиента" }).click();
  await expect(page.getByText("Не были минимум дней")).toBeVisible();
  await page.getByRole("button", { name: "Свой сценарий" }).click();
  await expect(page.getByText("Очередь пуста")).toBeVisible();
});

test("mobile viewport keeps primary navigation visible", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Сегодня" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Заказы" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Клиенты" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Финансы" }).first()).toBeVisible();
});
