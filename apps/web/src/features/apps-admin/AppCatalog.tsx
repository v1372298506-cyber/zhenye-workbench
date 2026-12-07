import { useState, type ReactNode } from "react";
import { MessageOutlined, PictureOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { Button, Card, Col, Empty, Modal, Row, Space, Tag, Typography } from "antd";
import { useNavigate, useParams } from "react-router-dom";
import type { WorkApp } from "../../types";

export const iconMap: Record<string, ReactNode> = {
  PictureOutlined: <PictureOutlined />,
  MessageOutlined: <MessageOutlined />,
  ThunderboltOutlined: <ThunderboltOutlined />,
};

export function AppsPage({ apps }: { apps: WorkApp[] }) {
  const nav = useNavigate();
  return (
    <div className="page">
      <Typography.Title level={2}>应用中心</Typography.Title>
      <Typography.Paragraph type="secondary">
        所有工具独立升级，工作台统一入口与权限。
      </Typography.Paragraph>
      <Row gutter={[18,18]} className="desktop-scroll-list" tabIndex={0} aria-label="可滚动列表">
        {apps.map((a) => (
          <Col xs={24} md={8} key={a.id}>
            <Card
              hoverable
              className="app-card"
              onClick={() =>
                a.openMode === "EMBED"
                  ? nav(`/apps/${a.id}`)
                  : window.open(a.url, "_blank")
              }
            >
              <div className="app-icon">{iconMap[a.icon]}</div>
              <Typography.Title level={4}>{a.name}</Typography.Title>
              <Typography.Paragraph>{a.description}</Typography.Paragraph>
              <Tag color={a.openMode === "EMBED" ? "purple" : "default"}>
                {a.openMode === "EMBED" ? "内嵌" : "新窗口"}
              </Tag>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
}

export function EmbeddedApp({ apps }: { apps: WorkApp[] }) {
  const { id } = useParams();
  const app = apps.find((a) => a.id === id);
  const [warn, setWarn] = useState(false);
  if (!app) return <Empty />;
  return (
    <div className="embed-page">
      <div className="embed-bar">
        <div>
          <Typography.Title level={4}>{app.name}</Typography.Title>
          <Typography.Text type="secondary">
            独立应用 · 保持单独升级
          </Typography.Text>
        </div>
        <Space>
          <Button onClick={() => setWarn(true)}>无法显示？</Button>
          <Button type="primary" onClick={() => window.open(app.url, "_blank")}>
            新页面打开
          </Button>
        </Space>
      </div>
      <iframe title={app.name} src={app.url} />
      <Modal
        open={warn}
        onCancel={() => setWarn(false)}
        onOk={() => window.open(app.url, "_blank")}
        okText="新页面打开"
        cancelText="取消"
        title="应用无法内嵌？"
      >
        <p>
          部分旧系统会禁止被其他网页嵌入。这不影响工具本身，先使用新页面打开；后续升级模板时再接入统一外壳。
        </p>
      </Modal>
    </div>
  );
}
