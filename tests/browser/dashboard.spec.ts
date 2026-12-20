import { test,expect } from '@playwright/test';
test('历史趋势、筛选、回答追溯与刷新不发起付费请求',async({page})=>{
  const paid:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&/\/api\/v1\/(runs|analyses)/.test(r.url()))paid.push(r.url())});
  await page.goto('/?from=2026-12-01&to=2026-12-19');
  await expect(page.getByRole('heading',{name:'日期趋势'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'问题矩阵'})).toBeVisible();
  await page.getByRole('link',{name:'Which tool helps with task 1?'}).click();
  await expect(page.getByRole('heading',{name:'回答与引用'})).toBeVisible();
  await expect(page.getByText('正式引用').first()).toBeVisible();
  await page.goBack();await expect(page.getByRole('heading',{name:'日期趋势'})).toBeVisible();
  await page.reload();await expect(page.getByRole('heading',{name:'日期趋势'})).toBeVisible();
  expect(paid).toEqual([]);
});
test('题库导入预览和批次详情',async({page})=>{
  await page.goto('/prompts');
  await expect(page.getByRole('heading',{name:'题库管理'})).toBeVisible();
  await page.getByPlaceholder('粘贴 Markdown 表格').fill('| p03 | Which tool helps with lectures? | discovery | 5 | study | lectures |');
  await page.getByRole('button',{name:'预览校验'}).click();
  await expect(page.getByText('识别 1 题')).toBeVisible();
  await page.getByRole('link',{name:'采集记录'}).click();
  await expect(page.getByRole('heading',{name:'批次列表'})).toBeVisible();
  await page.getByRole('table').getByRole('link').first().click();
  await expect(page.getByRole('heading',{name:'批次详情'})).toBeVisible();
  await page.getByLabel('分组方式').selectOption('type');
  await page.getByRole('button',{name:'persona',exact:true}).click();
  await expect(page.getByRole('heading',{name:'题目快照 · persona'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Which tool helps with task 2?'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Which tool helps with task 1?'})).toHaveCount(0);
});

test('按 Prompt 分类查看结果并追溯原始回答',async({page})=>{
  await page.goto('/?from=2026-12-01&to=2026-12-19');
  const category = page.getByRole('button',{name:'YouTube 时间戳笔记',exact:true});
  const categoryRow = page.getByRole('row').filter({has:category});
  await expect(categoryRow).toContainText('3 / 3');
  await expect(categoryRow).toContainText('100% · 3/3');
  await page.getByLabel('分组方式').selectOption('market');
  await expect(page.getByRole('button',{name:'工作',exact:true})).toBeVisible();
  await page.getByLabel('分组方式').selectOption('type');
  await page.getByRole('button',{name:'best',exact:true}).click();
  await expect(page.getByRole('combobox',{name:/^提问类型/})).toHaveValue('type:best');
  await expect(page.getByRole('link',{name:'Which tool helps with task 2?'})).toHaveCount(0);
  await page.getByRole('link',{name:'Which tool helps with task 1?'}).click();
  await expect(page.getByRole('heading',{name:'回答与引用'})).toBeVisible();
  await expect(page.getByText('HyNote is recommended.',{exact:false}).first()).toBeVisible();
});

test('自定义主题按当前成员重算历史提及率',async({page})=>{
  await page.goto('/prompts');
  await page.getByRole('button',{name:'新建主题'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('主题名称').fill('课堂复习');
  await dialog.getByRole('checkbox',{name:/p01/}).check();
  await dialog.getByRole('button',{name:'保存主题'}).click();
  await expect(page.getByRole('button',{name:'编辑 课堂复习'})).toBeVisible();
  await page.getByRole('button',{name:'新建主题'}).click();
  await dialog.getByLabel('主题名称').fill('会议纪要');
  await dialog.getByRole('checkbox',{name:/p02/}).check();
  await dialog.getByRole('button',{name:'保存主题'}).click();
  await expect(page.getByRole('button',{name:'编辑 会议纪要'})).toBeVisible();

  const overview = '/?from=2026-12-01&to=2026-12-19';
  await page.goto(overview);
  const studyRow=page.getByRole('row').filter({has:page.getByRole('button',{name:'课堂复习',exact:true})});
  const workRow=page.getByRole('row').filter({has:page.getByRole('button',{name:'会议纪要',exact:true})});
  await expect(studyRow).toContainText('100% (3/3)');
  await expect(studyRow).toContainText('50% (3/6)');
  await expect(workRow).toContainText('0% (0/6)');
  await studyRow.getByRole('button',{name:'课堂复习'}).click();
  await expect(page.getByRole('link',{name:'Which tool helps with task 1?'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Which tool helps with task 2?'})).toHaveCount(0);

  await page.getByRole('link',{name:'管理主题'}).click();
  await page.getByRole('button',{name:'编辑 课堂复习'}).click();
  await dialog.getByRole('checkbox',{name:/p02/}).check();
  await dialog.getByRole('button',{name:'保存主题'}).click();
  await expect(dialog).toHaveCount(0);
  await page.goto(overview);
  await expect(studyRow).toContainText('25% (3/12)');
  await expect(workRow).toContainText('0% (0/6)');
});
