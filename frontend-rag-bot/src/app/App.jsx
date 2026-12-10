import { Route, Routes } from "react-router-dom";
import { RagChatPage } from "../features/ai/pages/RagChatPage";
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
      <Route path="/buyer" element={<BuyerLayout />}>
        <Route index element={<PortalHome role="Buyer" />} />
      </Route>
      <Route path="/seller" element={<SellerLayout />}>
        <Route index element={<PortalHome role="Seller" />} />
      </Route>
      <Route path="/stocker" element={<StockerLayout />}>
        <Route index element={<PortalHome role="Stocker" />} />
      </Route>
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<PortalHome role="Admin" />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
