/* ============================================================
   sparkBook · src/shell/ProjectDialogs.tsx
   New Project and Clone, opened by event from anywhere. The folder
   they make opens as a project beside the ones already open.
   ============================================================ */
import { memo, useEffect, useState } from "react";
import { useProjects } from "@store/projects";
import { CloneDialog, NewProjectDialog } from "./projects/CreateDialogs";
import { getHomeDir } from "./projects/homeDir";
import { suggestedLocation } from "./projects/model";
import { activateProject } from "./projectSession";

export const ProjectDialogs = memo(function ProjectDialogs() {
  const [open, setOpen] = useState<"new" | "clone" | null>(null);
  const [location, setLocation] = useState("/");

  useEffect(() => {
    const show = async (which: "new" | "clone") => {
      setLocation(suggestedLocation(useProjects.getState().projects, await getHomeDir()));
      setOpen(which);
    };
    const onNew = () => void show("new");
    const onClone = () => void show("clone");
    window.addEventListener("spark:project:new", onNew);
    window.addEventListener("spark:project:clone", onClone);
    return () => {
      window.removeEventListener("spark:project:new", onNew);
      window.removeEventListener("spark:project:clone", onClone);
    };
  }, []);

  const onOpenChange = (o: boolean) => { if (!o) setOpen(null); };
  const done = (path: string) => void activateProject(path);
  return (
    <>
      <NewProjectDialog open={open === "new"} onOpenChange={onOpenChange} defaultLocation={location} onCreated={done} />
      <CloneDialog open={open === "clone"} onOpenChange={onOpenChange} defaultLocation={location} onCloned={done} />
    </>
  );
});
