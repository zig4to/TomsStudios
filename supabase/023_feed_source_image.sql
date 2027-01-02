-- Slika vira: pri YouTube kanalu njegova profilna slika, pri strani ikona (favicon).
-- Novim virom jo zapiše Edge Function `feed`.
alter table public.feed_sources add column image text check (image ~ '^https://');

update public.feed_sources set image = 'https://www.google.com/s2/favicons?sz=64&domain=' || case
    when feed_url like '%bbci.co.uk%' then 'bbc.co.uk'
    when feed_url like '%feedburner.com/ign%' then 'ign.com'
    else regexp_replace(substring(feed_url from '^https?://([^/]+)'), '^(www|img|feeds|static)\.', '') end
where kind = 'article';

update public.feed_sources s set image = v.image from (values
('UCyGa1YEx9ST66rYrJTGIKOw','https://yt3.googleusercontent.com/ytc/AIdro_lzayaNdDoCV3pc6hhSYTsZWdZX4dPFU6IA8JliY0LgEeEo=s88-c-k-c0x00ffffff-no-rj'),
('UCX6OQ3DkcsbYNE6H8uQQuVA','https://yt3.googleusercontent.com/nxYrc_1_2f77DoBadyxMTmv7ZpRZapHR5jbuYe7PlPd5cIRJxtNNEYyOC0ZsxaDyJJzXrnJiuDE=s88-c-k-c0x00ffffff-no-rj'),
('UCwmZiChSryoWQCZMIQezgTg','https://yt3.googleusercontent.com/4aOOdq9yagLxasYPhdG7qQEVP-nrcmqoFD74N-dxw9ctOxXZtuSTTZKGzNsx-Nn0OqzVGnPZUA=s88-c-k-c0x00ffffff-no-rj'),
('UCY1kMZp36IQSyNx_9h4mpCg','https://yt3.googleusercontent.com/ytc/AIdro_ksXY2REjZ6gYKSgnWT5jC_zT9mX900vyFtVinR8KbHww=s88-c-k-c0x00ffffff-no-rj'),
('UCsBjURrPoezykLs9EqgamOA','https://yt3.googleusercontent.com/3fPNbkf_xPyCleq77ZhcxyeorY97NtMHVNUbaAON_RBDH9ydL4hJkjxC8x_4mpuopkB8oI7Ct6Y=s88-c-k-c0x00ffffff-no-rj'),
('UCRijo3ddMTht_IHyNSNXpNQ','https://yt3.googleusercontent.com/nZRsCgyfOVFhBzY-YFV8AhdMcYAybNZ8uttjcsrUGOnGRSVF5yKqRh6XHIs_o03TcbixvlOZ=s88-c-k-c0x00ffffff-no-rj'),
('UCsXVk37bltHxD1rDPwtNM8Q','https://yt3.googleusercontent.com/ytc/AIdro_n1Ribd7LwdP_qKtqWL3ZDfIgv9M1d6g78VwpHGXVR2Ir4=s88-c-k-c0x00ffffff-no-rj'),
('UCWJ2lWNubArHWmf3FIHbfcQ','https://yt3.googleusercontent.com/8vOOjnfs-fvyfbMVCROJLwmJ1e42v6Cgid4p7lel-wYiZmhmd0ZZs1SS5XfbdOSvQkhZfp4DAQ=s88-c-k-c0x00ffffff-no-rj'),
('UCpVm7bg6pXKo1Pr6k5kxG9A','https://yt3.googleusercontent.com/4o29ZduZnGmxuRtqNf50bJtzmUtWaeh4W4cYuEXvQBz887R75UMRboX4zbNe71EO4hGgwwnr=s88-c-k-c0x00ffffff-no-rj'),
('UCqhnX4jA0A5paNd1v-zEysw','https://yt3.googleusercontent.com/UVXGOJKC_HxL3E5pPi-UP4QW1alBOQsdTFopjErTPqDbcqca2TRorjVpuMm3o6Lytw--pODIkQ=s88-c-k-c0x00ffffff-no-rj'),
('UCq2E1mIwUKMWzCA4liA_XGQ','https://yt3.googleusercontent.com/ytc/AIdro_mCSpBDGSScH-p2WZgteRPLbfYTv3x4axX0joyY83xhP_A=s88-c-k-c0x00ffffff-no-rj'),
('UCmnlTWVJysjWPFiZhQ5uudg','https://yt3.googleusercontent.com/ytc/AIdro_ksBIeROCqGyn6mU1evjMA9YpvI8FE-K-3Q5jP5FwbSR04=s88-c-k-c0x00ffffff-no-rj'),
('UCLA_DiR1FfKNvjuUpBHmylQ','https://yt3.googleusercontent.com/eIf5fNPcIcj9ig-wZBeq4stFy1lgjWTW1nLT5dYlFkHZprZ03QBiMcbpwNMB6XSBjrSFGtAGQg=s88-c-k-c0x00ffffff-no-rj'),
('UCIEv3lZ_tNXHzL3ox-_uUGQ','https://yt3.googleusercontent.com/iu8M-gugkNvz-lHxC1sMEfAlL7ONWbP91c5SM9bb98oCJAcYUl0HIAMZFFR2Dd-soGag1Y1y8A=s88-c-k-c0x00ffffff-no-rj'),
('UCHnyfMqiRRG1u-2MsSQLbXA','https://yt3.googleusercontent.com/7vCbvtCqtjQ3YLgsJt7Y952MQV1sBvhllSCSxHP8_sVZdcPCBrITfhkN2RdyCuwPnsByq-1GoA=s88-c-k-c0x00ffffff-no-rj'),
('UCBNkm8o5LiEVLxO8w0p2sfQ','https://yt3.googleusercontent.com/ytc/AIdro_m0JgCBMCYDFIhw7p5T9hzaXP71VvZbEiGDL33_kzeasw=s88-c-k-c0x00ffffff-no-rj'),
('UChBEbMKI1eCcejTtmI32UEw','https://yt3.googleusercontent.com/ytc/AIdro_nfXRvoxu5cFt2H4WhJfFLbL5SVdzmvEnFymnPzH3_1qPM=s88-c-k-c0x00ffffff-no-rj'),
('UCblfuW_4rakIf2h6aqANefA','https://yt3.googleusercontent.com/ytc/AIdro_k94J7kkxpmlJe3c2iDFJpHk8SAADPpf49cN7XjomXSzEE=s88-c-k-c0x00ffffff-no-rj'),
('UCB_qr75-ydFVKSF9Dmo6izg','https://yt3.googleusercontent.com/vpoaETGREjrZSH2aYrufkv2tOIi8GPVWlwKQsObUGYnStFTDxv7PkX1BysCMG9qOQYij8RVDHQ=s88-c-k-c0x00ffffff-no-rj'),
('UC2FZQeaJkpnO6IMkQglvPsg','https://yt3.googleusercontent.com/8pPPiQOTjnJ465f8SKlJzTsLF-WPn8ZK7E6CBXZoLVWTGYBlFf-23JuBiMn-J1bC97PRvS_Le9w=s88-c-k-c0x00ffffff-no-rj'),
('UCAuUUnT6oDeKwE6v1NGQxug','https://yt3.googleusercontent.com/ytc/AIdro_koIFcCOrvh0KThLNOiazAIDu6hcs8bjkGNwe1f6A_OYm8=s88-c-k-c0x00ffffff-no-rj'),
('UCBJycsmduvYEL83R_U4JriQ','https://yt3.googleusercontent.com/qu4TmIaYUlS41-dJ9gZ7DUR3nilvmB5_11i6OKSdvNnBNiyOusZP1bMN6ICnuxtjFBb6ioKgRQ=s88-c-k-c0x00ffffff-no-rj')
) v(channel_id, image) where v.channel_id = s.channel_id;
