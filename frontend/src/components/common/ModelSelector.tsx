import React, { useMemo, useState } from 'react';
import { Button, Divider, Input, Select, Space, Tooltip, message } from 'antd';
import { Cpu, Plus, RefreshCw, Zap } from 'lucide-react';
import { testLlm } from '../../api/client';
import type { ModelOption } from '../../types';

interface ModelSelectorProps {
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels?: boolean;
  compact?: boolean;
  onSelectModel: (model: string) => void;
  onAddCustomModel: (model: string) => void;
  onRefreshModels: () => Promise<void> | void;
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  models,
  customModels,
  selectedModel,
  loadingModels = false,
  compact = false,
  onSelectModel,
  onAddCustomModel,
  onRefreshModels,
}) => {
  const [customInput, setCustomInput] = useState('');
  const [testing, setTesting] = useState(false);

  const options = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ label: React.ReactNode; value: string; searchText: string }> = [];

    const pushItem = (id: string, badge?: string) => {
      const clean = id.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      list.push({
        value: clean,
        searchText: clean.toLowerCase(),
        label: (
          <div className="kb-model-option">
            <span className="kb-model-option-id">{clean}</span>
            {badge ? <span className="kb-model-option-badge">{badge}</span> : null}
          </div>
        ),
      });
    };

    for (const m of models) {
      pushItem(m.id, m.ownedBy && m.ownedBy !== 'env' ? m.ownedBy : undefined);
    }
    for (const cm of customModels) {
      pushItem(cm, '自定义');
    }
    if (selectedModel && !seen.has(selectedModel)) {
      pushItem(selectedModel, '当前');
    }
    return list;
  }, [models, customModels, selectedModel]);

  const handleAddCustom = () => {
    const clean = customInput.trim();
    if (!clean) return;
    onAddCustomModel(clean);
    onSelectModel(clean);
    setCustomInput('');
    message.success(`已添加并切换到模型 ${clean}`);
  };

  const handleTest = async () => {
    if (!selectedModel) {
      message.warning('请先选择一个模型');
      return;
    }
    setTesting(true);
    try {
      const res = await testLlm(selectedModel);
      message.success(`模型 ${res.model} 连通正常（回复：${res.reply || 'OK'}）`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '连通性测试失败');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="kb-model-selector">
      <Select
        size="small"
        showSearch
        value={selectedModel || undefined}
        placeholder="选择大模型"
        loading={loadingModels}
        style={{ width: compact ? 168 : 210 }}
        popupMatchSelectWidth={280}
        suffixIcon={<Cpu size={13} />}
        optionFilterProp="value"
        options={options}
        onChange={(val) => onSelectModel(val)}
        dropdownRender={(menu) => (
          <div>
            <div className="kb-model-dropdown-top">
              <span className="kb-model-dropdown-title">可用模型列表</span>
              <Button
                type="text"
                size="small"
                icon={<RefreshCw size={12} className={loadingModels ? 'kb-spin' : ''} />}
                onClick={() => void onRefreshModels()}
              >
                刷新列表
              </Button>
            </div>
            {menu}
            <Divider style={{ margin: '6px 0' }} />
            <div className="kb-model-custom-row">
              <Space.Compact style={{ width: '100%' }} size="small">
                <Input
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustom();
                    }
                  }}
                  placeholder="输入自定义模型 ID…"
                />
                <Button
                  type="primary"
                  icon={<Plus size={12} />}
                  onClick={handleAddCustom}
                >
                  添加
                </Button>
              </Space.Compact>
            </div>
          </div>
        )}
      />
      <Tooltip title={`测试 ${selectedModel || '当前模型'} 连通性`}>
        <Button
          size="small"
          type="text"
          loading={testing}
          icon={<Zap size={13} />}
          className="kb-model-test-btn"
          onClick={() => void handleTest()}
        >
          {compact ? '' : '测连通'}
        </Button>
      </Tooltip>
    </div>
  );
};
