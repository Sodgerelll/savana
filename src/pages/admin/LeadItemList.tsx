import type { Product } from "../../data/products";
import type { ChatLeadItem } from "../../lib/chat/types";
import { getProductPrimaryImage } from "../../lib/storefrontHelpers";

/**
 * A chat request's items with the catalogue photo beside each. A lead stores no picture
 * of its own, so the product is found the way conversion finds it (id, then exact name).
 */
export function LeadItemList({
  items,
  products,
  size = "sm",
}: {
  items: ChatLeadItem[];
  products: Product[];
  size?: "sm" | "md";
}) {
  return (
    <ul className={`chat-lead-items chat-lead-items-${size}`}>
      {items.map((item, index) => {
        const product = products.find(
          (entry) =>
            (item.productId !== null && entry.id === item.productId) ||
            entry.name.toLowerCase() === item.name.trim().toLowerCase(),
        );
        const image = product ? getProductPrimaryImage(product) : "";

        return (
          <li key={`${item.productId ?? item.name}-${item.variant ?? ""}-${index}`}>
            <span className="chat-lead-item-thumb">
              {image ? (
                <img src={image} alt={item.name} loading="lazy" />
              ) : (
                <span aria-hidden="true">{item.name.trim().slice(0, 1).toUpperCase() || "?"}</span>
              )}
            </span>
            <span className="chat-lead-item-text">
              <span className="chat-lead-item-name">{item.name}</span>
              <small>
                {item.variant ? `${item.variant} · ` : ""}× {item.quantity}
              </small>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
