import React from 'react';
import { CloudProject } from '../../types';
import { ProjectCard } from './ProjectCard';

interface ProjectGridProps {
  projects: CloudProject[];
}

export const ProjectGrid: React.FC<ProjectGridProps> = ({ projects }) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      {projects.map((project) => (
        <ProjectCard key={project.id} project={project} />
      ))}
    </div>
  );
};
