import React, { useMemo, useState } from 'react';
import { Button, Dropdown, Input, Tooltip, Tree, type MenuProps } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  BookOpen,
  Edit3,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  History,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { TreeFileItem, TreeResponse } from '../../types';

interface KbSidebarTreeProps {
  tree: TreeResponse | null;
  activePath: string;
  onSelectDoc: (path: string) => void;
  onCreateBlankDoc: () => void;
  onEditDoc: (path: string) => void;
  onRenameDoc: (file: TreeFileItem) => void;
  onOpenHistory: (file: TreeFileItem) => void;
  onDeleteDoc: (file: TreeFileItem) => void;
  onCreateCompanionDoc: (file: TreeFileItem) => void;
}

export const KbSidebarTree: React.FC<KbSidebarTreeProps> = ({
  tree,
  activePath,
  onSelectDoc,
  onCreateBlankDoc,
  onEditDoc,
  onRenameDoc,
  onOpenHistory,
  onDeleteDoc,
  onCreateCompanionDoc,
}) => {
  const [filterText, setFilterText] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([
    'sec:00-public',
    'sec:10-internal',
    'sec:20-projects',
    'sec:30-references',
    'sec:99-inbox',
  ]);

  const buildFileMenu = (file: TreeFileItem): MenuProps => {
    if (file.scope === 'public') {
      return {
        items: [
          {
            key: 'read',
            label: '打开阅读',
            icon: <BookOpen size={13} />,
          },
          {
            key: 'companion',
            label: '用 AI 补充内部口径',
            icon: <FilePlus2 size={13} />,
          },
        ],
        onClick: (info) => {
          info.domEvent.stopPropagation();
          if (info.key === 'read') onSelectDoc(file.path);
          if (info.key === 'companion') onCreateCompanionDoc(file);
        },
      };
    }

    return {
      items: [
        {
          key: 'edit',
          label: '编辑笔记',
          icon: <Edit3 size={13} />,
        },
        {
          key: 'rename',
          label: '重命名 / 移动目录',
          icon: <FolderInput size={13} />,
        },
        {
          key: 'history',
          label: '查看历史版本',
          icon: <History size={13} />,
        },
        { type: 'divider' },
        {
          key: 'delete',
          label: '移入回收站',
          icon: <Trash2 size={13} />,
          danger: true,
        },
      ],
      onClick: (info) => {
        info.domEvent.stopPropagation();
        if (info.key === 'edit') onEditDoc(file.path);
        if (info.key === 'rename') onRenameDoc(file);
        if (info.key === 'history') onOpenHistory(file);
        if (info.key === 'delete') onDeleteDoc(file);
      },
    };
  };

  const { treeData, allFolderKeys } = useMemo(() => {
    if (!tree) return { treeData: [] as DataNode[], allFolderKeys: [] as string[] };
    const kw = filterText.trim().toLowerCase();
    const folderKeys: string[] = [];

    const matchesFile = (f: TreeFileItem) => {
      if (!kw) return true;
      return (
        f.title.toLowerCase().includes(kw) ||
        f.path.toLowerCase().includes(kw) ||
        (f.tags || []).some((t) => t.toLowerCase().includes(kw))
      );
    };

    const renderFileNode = (f: TreeFileItem): DataNode => {
      const menuProps = buildFileMenu(f);
      return {
        key: f.path,
        isLeaf: true,
        icon: f.scope === 'internal' ? <Lock size={13} className="kb-tree-icon-int" /> : <FileText size={13} className="kb-tree-icon-pub" />,
        title: (
          <Dropdown menu={menuProps} trigger={['contextMenu']}>
            <div className="kb-tree-file-row">
              <span className="kb-tree-file-title" title={f.title}>
                {f.title}
              </span>
              <Dropdown menu={menuProps} trigger={['click']}>
                <button
                  type="button"
                  className="kb-tree-more-btn"
                  onClick={(e) => e.stopPropagation()}
                  aria-label="更多操作"
                >
                  <MoreHorizontal size={13} />
                </button>
              </Dropdown>
            </div>
          </Dropdown>
        ),
      };
    };

    const nodes: DataNode[] = [];
    for (const sec of tree.sections) {
      const secKey = `sec:${sec.id}`;
      folderKeys.push(secKey);

      const children: DataNode[] = [];

      // Direct files
      for (const f of sec.files) {
        if (matchesFile(f)) children.push(renderFileNode(f));
      }

      // Subfolders
      for (const folder of sec.folders) {
        const matchedFiles = folder.files.filter(matchesFile);
        if (kw && matchedFiles.length === 0) continue;
        const fKey = `dir:${sec.id}/${folder.name}`;
        folderKeys.push(fKey);
        const cleanFolderLabel = folder.name.replace(/^\d+[-_.\s]+/, '').trim() || folder.name;
        children.push({
          key: fKey,
          selectable: false,
          icon: <Folder size={13} className="kb-tree-icon-dir" />,
          title: (
            <span className="kb-tree-folder-title">
              <span>{cleanFolderLabel}</span>
              <span className="kb-tree-count">{matchedFiles.length}</span>
            </span>
          ),
          children: matchedFiles.map(renderFileNode),
        });
      }

      if (kw && children.length === 0) continue;

      const totalInSec =
        sec.files.length + sec.folders.reduce((acc, fl) => acc + fl.files.length, 0);

      nodes.push({
        key: secKey,
        selectable: false,
        icon:
          sec.scope === 'public' ? (
            <BookOpen size={14} className="kb-tree-icon-pub" />
          ) : (
            <Lock size={14} className="kb-tree-icon-int" />
          ),
        title: (
          <span className="kb-tree-section-title">
            <span>{sec.label}</span>
            <span className="kb-tree-count">{totalInSec}</span>
          </span>
        ),
        children,
      });
    }

    return { treeData: nodes, allFolderKeys: folderKeys };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, filterText]);

  const effectiveExpandedKeys = filterText.trim() ? allFolderKeys : expandedKeys;

  return (
    <div className="kb-sidebar-tree">
      <div className="kb-sidebar-header">
        <span className="kb-sidebar-title">知识目录</span>
        <Tooltip title="手动新建空白内部笔记">
          <Button
            type="text"
            size="small"
            icon={<Plus size={14} />}
            className="kb-sidebar-add-btn"
            onClick={onCreateBlankDoc}
          />
        </Tooltip>
      </div>

      <div className="kb-sidebar-filter">
        <Input
          allowClear
          size="small"
          prefix={<Search size={13} className="kb-muted-icon" />}
          placeholder="筛选目录或标签…"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
      </div>

      <div className="kb-sidebar-tree-scroll">
        <Tree.DirectoryTree
          blockNode
          showIcon
          expandAction="click"
          selectedKeys={activePath ? [activePath] : []}
          expandedKeys={effectiveExpandedKeys}
          onExpand={(keys) => setExpandedKeys(keys)}
          treeData={treeData}
          onSelect={(keys, info) => {
            if (info.node.isLeaf && keys[0]) {
              onSelectDoc(String(keys[0]));
            }
          }}
        />
      </div>
    </div>
  );
};
