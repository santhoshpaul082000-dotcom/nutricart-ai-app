import { Route, Routes } from "react-router-dom";
import { RagChatPage } from "../features/ai/pages/RagChatPage";
import { AiAssistantPage } from "../features/ai/pages/AiAssistantPage.jsx";
import { AiAssistantSettingsPage } from "../features/admin/pages/AiAssistantSettingsPage.jsx";
import { LoginPage } from "../features/auth/pages/LoginPage.jsx";
import { NutritionPreferencesPage } from "../features/auth/pages/NutritionPreferencesPage.jsx";
import { RegisterPage } from "../features/auth/pages/RegisterPage.jsx";
import { SellerInventoryPage } from "../features/inventory/pages/SellerInventoryPage.jsx";
import { StockerInventoryPage } from "../features/inventory/pages/StockerInventoryPage.jsx";
import { ProductBrowsePage } from "../features/catalog/pages/ProductBrowsePage.jsx";
import { ProductDetailPage } from "../features/catalog/pages/ProductDetailPage.jsx";
import { CartPage } from "../features/cart/pages/CartPage.jsx";
import { CheckoutPage } from "../features/checkout/pages/CheckoutPage.jsx";
import { AdminLayout } from "../shared/layouts/AdminLayout";
import { BuyerLayout } from "../shared/layouts/BuyerLayout";
import { SellerLayout } from "../shared/layouts/SellerLayout";
import { StockerLayout } from "../shared/layouts/StockerLayout";
import { NotFoundPage } from "./NotFoundPage";
import { PortalHome } from "./PortalHome";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RagChatPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/buyer" element={<BuyerLayout />}>
        <Route index element={<ProductBrowsePage />} />
        <Route path="products/:productId" element={<ProductDetailPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route path="assistant" element={<AiAssistantPage />} />
        <Route path="settings/nutrition-preferences" element={<NutritionPreferencesPage />} />
      </Route>
      <Route path="/seller" element={<SellerLayout />}>
        <Route index element={<PortalHome role="Seller" />} />
        <Route path="inventory" element={<SellerInventoryPage />} />
      </Route>
      <Route path="/stocker" element={<StockerLayout />}>
        <Route index element={<PortalHome role="Stocker" />} />
        <Route path="inventory" element={<StockerInventoryPage />} />
      </Route>
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<PortalHome role="Admin" />} />
        <Route path="settings" element={<AiAssistantSettingsPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
