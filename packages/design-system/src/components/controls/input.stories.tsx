import { Input } from "./input";
import { SearchInput } from "./search-input";

export default { title: "Controls/Input" };

export function Types() {
  return (
    <div className="flex max-w-sm flex-col gap-space-100">
      <Input placeholder="Display name" />
      <Input type="email" placeholder="you@example.com" />
      <Input type="password" placeholder="••••••••" />
      <Input type="number" placeholder="15" />
    </div>
  );
}

export function States() {
  return (
    <div className="flex max-w-sm flex-col gap-space-100">
      <Input defaultValue="Valid value" />
      <Input defaultValue="not-an-email" aria-invalid />
      <Input defaultValue="Read only" disabled />
    </div>
  );
}

export function Search() {
  return (
    <div className="flex max-w-sm flex-col gap-space-100">
      <SearchInput aria-label="Search orders" placeholder="Search orders" />
      <SearchInput aria-label="Search orders" defaultValue="Ada" />
    </div>
  );
}
