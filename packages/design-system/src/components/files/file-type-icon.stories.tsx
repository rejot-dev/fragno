import { FileTypeIcon } from "./file-type-icon";

export default { title: "Files/File type icon" };

export function Sizes() {
  return (
    <div className="flex items-end gap-space-300 p-space-300">
      <FileTypeIcon type="pdf" className="h-5 w-4" />
      <FileTypeIcon type="docx" className="h-5 w-4" />
      <FileTypeIcon type="pdf" className="h-10 w-8" />
      <FileTypeIcon type="docx" className="h-10 w-8" />
    </div>
  );
}
