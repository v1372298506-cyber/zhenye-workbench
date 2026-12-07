// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {api} from '../../api';
import {WeeklyDispatchCities,type DispatchCityReport} from './WeeklyDispatchCities';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('antd',()=>({Button:({children}: {children: string})=><button>{children}</button>}));

it('shows only the first five confirmed cities in the report',async()=>{
  const report: DispatchCityReport = {
    cities:['北京','成都','上海','广州','深圳','武汉','城市待确认'].map((cityName,index)=>({
      cityCode:index===6?null:String(100000+index),
      cityName,
      unresolved:index===6,
      dispatchCustomers:[6,5,4,3,2,1,9][index],
      share:[20,16.67,13.33,10,6.67,3.33,30][index],
    })),
    coverageCount:30,
    totalDispatchCustomers:24,
    syncStatus:'SUCCESS',
  };
  vi.mocked(api).mockResolvedValue(report);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const container=document.createElement('div');
  const root=createRoot(container);
  try {
    await act(async()=>root.render(<WeeklyDispatchCities active query="brand=YEMEI"/>));
    const cities=Array.from(container.querySelectorAll('ol li strong')).map(city=>city.textContent);
    expect(cities).toEqual(['北京','成都','上海','广州','深圳']);
    expect(container.querySelector('ol')?.textContent).toContain('20.00%');
    expect(Array.from(container.querySelectorAll('button')).map(button=>button.textContent)).toEqual(['刷新地区']);
    expect(container.querySelector('table')).toBeNull();
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
